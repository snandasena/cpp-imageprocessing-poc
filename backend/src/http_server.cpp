#include "app/http_server.hpp"
#include "app/logging.hpp"
#include "app/websocket_image_stream.hpp"

#include <opencv2/imgcodecs.hpp>

#include <algorithm>
#include <stdexcept>
#include <utility>
#include <vector>

namespace app {
    namespace {
        std::vector<unsigned char> request_bytes(const std::string &body) {
            return {body.begin(), body.end()};
        }
    } // namespace

    HttpServer::HttpServer(ImageService &image_service, std::string frontend_origin,
                           std::shared_ptr<WebSocketImageStream> image_stream)
        : image_service_(image_service), frontend_origin_(std::move(frontend_origin)),
          image_stream_(std::move(image_stream)) {
        if (!image_stream_) {
            throw std::invalid_argument("An image WebSocket stream is required");
        }
        server_.set_payload_max_length(20 * 1024 * 1024);
        server_.set_logger([](const httplib::Request &request, const httplib::Response &response) {
            log(LogLevel::info, "http", request.method + " " + request.path + " -> " +
                                        std::to_string(response.status));
        });
        server_.set_pre_routing_handler([this](const httplib::Request &request, httplib::Response &response) {
            set_cors(request, response);
            if (request.method == "OPTIONS") {
                response.status = 204;
                return httplib::Server::HandlerResponse::Handled;
            }
            return httplib::Server::HandlerResponse::Unhandled;
        });
        configure_routes();
    }

    bool HttpServer::listen(const std::string &host, int port) {
        return server_.listen(host, port);
    }

    void HttpServer::set_cors(const httplib::Request &request, httplib::Response &response) const {
        const auto origin = request.get_header_value("Origin");
        if (!origin.empty() && origin == frontend_origin_) {
            response.set_header("Access-Control-Allow-Origin", frontend_origin_);
            response.set_header("Vary", "Origin");
        }
        response.set_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
        response.set_header("Access-Control-Allow-Headers", "Content-Type");
        response.set_header("Access-Control-Expose-Headers", "X-Image-Version, X-Image-Width, X-Image-Height");
    }

    void HttpServer::send_error(httplib::Response &response, int status, const std::string &message) {
        log(status >= 500 ? LogLevel::error : LogLevel::warning, "http",
            "request rejected status=" + std::to_string(status) + " reason=" + message);
        response.status = status;
        response.set_content(nlohmann::json{{"error", message}}.dump(), "application/json");
    }

    void HttpServer::configure_routes() {
        server_.Get("/api/health", [](const httplib::Request &, httplib::Response &response) {
            response.set_content(R"({"status":"ok"})", "application/json");
        });

        server_.Post("/api/images", [this](const httplib::Request &request, httplib::Response &response) {
            const auto content_type = request.get_header_value("Content-Type");
            if (content_type.rfind("image/png", 0) != 0 && content_type.rfind("image/jpeg", 0) != 0 &&
                content_type.rfind("image/jpg", 0) != 0) {
                send_error(response, 415, "Content-Type must be image/png or image/jpeg");
                return;
            }
            try {
                const auto snapshot = image_service_.create(request_bytes(request.body));
                const auto result = nlohmann::json{
                    {"id", snapshot.id}, {"version", snapshot.version},
                    {"width", snapshot.pixels.cols}, {"height", snapshot.pixels.rows},
                    {"imageUrl", "/api/images/" + snapshot.id}
                };
                response.status = 201;
                response.set_content(result.dump(), "application/json");
            } catch (const std::invalid_argument &error) {
                send_error(response, 400, error.what());
            } catch (const std::exception &error) {
                send_error(response, 503, error.what());
            }
        });

        server_.Get("/api/images", [this](const httplib::Request &, httplib::Response &response) {
            const auto images = image_service_.list();
            auto result = nlohmann::json::array();
            for (const auto &image: images) {
                result.push_back({
                    {"id", image.id}, {"version", image.version},
                    {"width", image.width}, {"height", image.height}
                });
            }
            response.set_header("Cache-Control", "no-store");
            response.set_content(result.dump(), "application/json");
        });

        server_.Get(R"(/api/images/([0-9]+))",
                    [this](const httplib::Request &request, httplib::Response &response) {
                        try {
                            const auto snapshot = image_service_.get(request.matches[1]);
                            std::vector<unsigned char> png;
                            if (!cv::imencode(".png", snapshot.pixels, png)) {
                                throw std::runtime_error("Unable to encode image snapshot");
                            }
                            response.set_header("X-Image-Version", std::to_string(snapshot.version));
                            response.set_header("X-Image-Width", std::to_string(snapshot.pixels.cols));
                            response.set_header("X-Image-Height", std::to_string(snapshot.pixels.rows));
                            response.set_content(std::string(png.begin(), png.end()), "image/png");
                        } catch (const std::out_of_range &error) {
                            send_error(response, 404, error.what());
                        } catch (const std::exception &error) {
                            send_error(response, 500, error.what());
                        }
                    });

        server_.WebSocket(R"(/ws/images/([0-9]+))",
                          [this](const httplib::Request &request, httplib::ws::WebSocket &socket) {
                              const auto image_id = request.matches[1].str();
                              const auto subscription = image_stream_->subscribe(image_id, socket);
                              try {
                                  const auto frame = image_service_.render_current(image_id);
                                  image_stream_->send_current(subscription, frame.version, frame.jpeg);

                                  std::string message;
                                  while (socket.is_open()) {
                                      if (socket.read(message) == httplib::ws::Fail) break;
                                  }
                              } catch (const std::exception &error) {
                                  log(LogLevel::error, "websocket", "image stream failed image_id=" + image_id +
                                                                    " reason=" + error.what());
                                  socket.close(httplib::ws::CloseStatus::InternalError,
                                               "Unable to render image stream");
                              } catch (...) {
                                  log(LogLevel::error, "websocket", "image stream failed image_id=" + image_id);
                                  socket.close(httplib::ws::CloseStatus::InternalError,
                                               "Unable to render image stream");
                              }
                              image_stream_->unsubscribe(subscription);
                          });

        server_.Post(R"(/api/images/([0-9]+)/operations)",
                     [this](const httplib::Request &request, httplib::Response &response) {
                         try {
                             const auto operation = nlohmann::json::parse(request.body);
                             response.set_content(image_service_.apply(request.matches[1], operation).dump(),
                                                  "application/json");
                         } catch (const nlohmann::json::parse_error &) {
                             send_error(response, 400, "Request body must be valid JSON");
                         } catch (const nlohmann::json::exception &) {
                             send_error(response, 400, "Operation fields have invalid types or values");
                         } catch (const std::invalid_argument &error) {
                             send_error(response, 400, error.what());
                         } catch (const std::out_of_range &error) {
                             send_error(response, 404, error.what());
                         } catch (const std::exception &error) {
                             send_error(response, 503, error.what());
                         }
                     });
    }
} // namespace app

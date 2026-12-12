#include "app/http_server.hpp"
#include "app/logging.hpp"
#include "app/rabbit_event_publisher.hpp"
#include "app/websocket_image_stream.hpp"

#include <charconv>
#include <cstdlib>
#include <memory>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>

namespace {

std::string env_or(const char* name, const char* fallback) {
    const char* value = std::getenv(name);
    std::string result = value && *value ? value : fallback;
    while (!result.empty() && (result.back() == '\r' || result.back() == '\n')) {
        result.pop_back();
    }
    return result.empty() ? fallback : result;
}

int port_from_environment() {
    const auto value = env_or("HTTP_PORT", "8080");
    const auto first = value.find_first_not_of(" \t\r\n");
    const auto last = value.find_last_not_of(" \t\r\n");
    if (first == std::string::npos) {
        throw std::runtime_error("HTTP_PORT must be a valid TCP port from 1 to 65535");
    }
    const std::string_view text(value.data() + first, last - first + 1);
    int port = 0;
    const auto [end, error] = std::from_chars(text.data(), text.data() + text.size(), port);
    if (error != std::errc{} || end != text.data() + text.size() || port < 1 || port > 65535) {
        throw std::runtime_error("HTTP_PORT must be a valid TCP port from 1 to 65535");
    }
    return port;
}

}  // namespace

int main() {
    try {
        auto rabbit_config = app::RabbitConfig::from_environment();
        app::log(app::LogLevel::info, "startup", "RabbitMQ publisher configured host=" + rabbit_config.host +
                                                       " port=" + std::to_string(rabbit_config.port) +
                                                       " exchange=" + rabbit_config.exchange);
        auto publisher = std::make_shared<app::RabbitEventPublisher>(std::move(rabbit_config));
        auto image_stream = std::make_shared<app::WebSocketImageStream>();
        app::ImageService image_service(std::move(publisher), image_stream);
        app::HttpServer server(image_service, env_or("FRONTEND_ORIGIN", "http://localhost:5173"),
                               image_stream);
        const auto host = env_or("HTTP_HOST", "0.0.0.0");
        const auto port = port_from_environment();
        app::log(app::LogLevel::info, "startup", "HTTP service listening on " + host + ':' +
                                                       std::to_string(port));
        if (!server.listen(host, port)) {
            app::log(app::LogLevel::error, "startup", "HTTP server failed to listen on " + host + ':' +
                                                          std::to_string(port));
            return 1;
        }
    } catch (const std::exception& error) {
        app::log(app::LogLevel::error, "startup",
                 std::string("Image service startup failed: ") + error.what());
        return 1;
    }
    return 0;
}

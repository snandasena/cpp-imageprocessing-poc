#pragma once

#include "app/image_service.hpp"

#include <httplib.h>

#include <memory>
#include <string>

namespace app {

class WebSocketImageStream;

class HttpServer {
public:
    HttpServer(ImageService& image_service, std::string frontend_origin,
               std::shared_ptr<WebSocketImageStream> image_stream);
    bool listen(const std::string& host, int port);

private:
    void configure_routes();
    void set_cors(const httplib::Request& request, httplib::Response& response) const;
    static void send_error(httplib::Response& response, int status, const std::string& message);

    ImageService& image_service_;
    std::string frontend_origin_;
    std::shared_ptr<WebSocketImageStream> image_stream_;
    httplib::Server server_;
};

}  // namespace app

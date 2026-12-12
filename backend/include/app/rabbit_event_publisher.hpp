#pragma once

#include "app/event_publisher.hpp"

#include <string>

namespace app {

struct RabbitConfig {
    std::string host;
    int port;
    std::string username;
    std::string password;
    std::string virtual_host;
    std::string exchange;

    static RabbitConfig from_environment();
};

class RabbitEventPublisher final : public EventPublisher {
public:
    explicit RabbitEventPublisher(RabbitConfig config);
    void publish(const std::string& routing_key, const std::string& payload) override;

private:
    RabbitConfig config_;
};

}  // namespace app

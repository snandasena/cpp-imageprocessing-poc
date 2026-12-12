#pragma once

#include <string>

namespace app {

class EventPublisher {
public:
    virtual ~EventPublisher() = default;
    virtual void publish(const std::string& routing_key, const std::string& payload) = 0;
};

}  // namespace app

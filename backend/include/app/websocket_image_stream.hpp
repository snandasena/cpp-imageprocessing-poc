#pragma once

#include "app/image_frame_publisher.hpp"

#include <httplib.h>

#include <memory>
#include <mutex>
#include <string>
#include <unordered_map>
#include <vector>

namespace app {

class WebSocketImageStream final : public ImageFramePublisher {
public:
    struct Subscription;
    using SubscriptionPtr = std::shared_ptr<Subscription>;

    SubscriptionPtr subscribe(const std::string& image_id, httplib::ws::WebSocket& socket);
    void send_current(const SubscriptionPtr& subscription, std::uint64_t version,
                      const std::vector<unsigned char>& jpeg);
    void unsubscribe(const SubscriptionPtr& subscription);
    void publish_image_frame(const std::string& image_id, std::uint64_t version,
                             const std::vector<unsigned char>& jpeg) override;

private:
    static std::string encode_frame(std::uint64_t version,
                                    const std::vector<unsigned char>& jpeg);
    static bool send_frame(const SubscriptionPtr& subscription, std::uint64_t version,
                           const std::string& frame);

    std::mutex subscriptions_mutex_;
    std::unordered_map<std::string, std::vector<SubscriptionPtr>> subscriptions_;
};

}  // namespace app

#include "app/websocket_image_stream.hpp"

#include "app/logging.hpp"

#include <algorithm>
#include <cstdint>
#include <mutex>
#include <string>

namespace app {

struct WebSocketImageStream::Subscription {
    std::string image_id;
    httplib::ws::WebSocket* socket;
    std::mutex send_mutex;
    std::uint64_t last_version = 0;
    bool active = true;
};

WebSocketImageStream::SubscriptionPtr WebSocketImageStream::subscribe(
    const std::string& image_id, httplib::ws::WebSocket& socket) {
    auto subscription = std::make_shared<Subscription>();
    subscription->image_id = image_id;
    subscription->socket = &socket;
    {
        std::lock_guard lock(subscriptions_mutex_);
        subscriptions_[image_id].push_back(subscription);
    }
    log(LogLevel::info, "websocket", "client subscribed image_id=" + image_id);
    return subscription;
}

void WebSocketImageStream::send_current(const SubscriptionPtr& subscription,
                                        std::uint64_t version,
                                        const std::vector<unsigned char>& jpeg) {
    (void)send_frame(subscription, version, encode_frame(version, jpeg));
}

void WebSocketImageStream::unsubscribe(const SubscriptionPtr& subscription) {
    if (!subscription) return;

    {
        std::lock_guard lock(subscriptions_mutex_);
        const auto image = subscriptions_.find(subscription->image_id);
        if (image != subscriptions_.end()) {
            auto& clients = image->second;
            clients.erase(std::remove(clients.begin(), clients.end(), subscription), clients.end());
            if (clients.empty()) subscriptions_.erase(image);
        }
    }
    {
        std::lock_guard lock(subscription->send_mutex);
        subscription->active = false;
        subscription->socket = nullptr;
    }
    log(LogLevel::info, "websocket", "client unsubscribed image_id=" + subscription->image_id);
}

void WebSocketImageStream::publish_image_frame(const std::string& image_id,
                                               std::uint64_t version,
                                               const std::vector<unsigned char>& jpeg) {
    std::vector<SubscriptionPtr> clients;
    {
        std::lock_guard lock(subscriptions_mutex_);
        const auto image = subscriptions_.find(image_id);
        if (image != subscriptions_.end()) clients = image->second;
    }

    if (clients.empty()) return;

    const auto frame = encode_frame(version, jpeg);
    std::size_t delivered = 0;
    for (const auto& client : clients) {
        if (send_frame(client, version, frame)) ++delivered;
    }
    log(LogLevel::info, "websocket", "published image frame image_id=" + image_id +
                                          " version=" + std::to_string(version) +
                                          " clients=" + std::to_string(delivered) + "/" +
                                              std::to_string(clients.size()) +
                                          " jpeg_bytes=" + std::to_string(jpeg.size()));
}

std::string WebSocketImageStream::encode_frame(std::uint64_t version,
                                               const std::vector<unsigned char>& jpeg) {
    std::string frame(8, '\0');
    for (std::size_t index = 0; index < 8; ++index) {
        const auto shift = static_cast<unsigned int>((7 - index) * 8);
        frame[index] = static_cast<char>((version >> shift) & 0xffU);
    }
    frame.append(reinterpret_cast<const char*>(jpeg.data()), jpeg.size());
    return frame;
}

bool WebSocketImageStream::send_frame(const SubscriptionPtr& subscription,
                                      std::uint64_t version, const std::string& frame) {
    std::lock_guard lock(subscription->send_mutex);
    if (!subscription->active || subscription->socket == nullptr ||
        version <= subscription->last_version || !subscription->socket->is_open()) {
        return false;
    }
    if (!subscription->socket->send(frame.data(), frame.size())) {
        subscription->active = false;
        log(LogLevel::warning, "websocket", "failed to send image frame image_id=" +
                                                 subscription->image_id);
        return false;
    }
    subscription->last_version = version;
    return true;
}

}  // namespace app

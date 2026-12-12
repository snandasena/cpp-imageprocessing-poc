#pragma once

#include "app/event_publisher.hpp"
#include "app/image_frame_publisher.hpp"
#include "app/render_service.hpp"

#include <nlohmann/json.hpp>
#include <opencv2/core/mat.hpp>

#include <cstdint>
#include <memory>
#include <mutex>
#include <string>
#include <unordered_map>
#include <vector>

namespace app {
    struct ImageSnapshot {
        std::string id;
        std::uint64_t version;
        cv::Mat pixels;
    };

    struct ImageInfo {
        std::string id;
        std::uint64_t version;
        int width;
        int height;
    };

    class ImageService {
    public:
        explicit ImageService(std::shared_ptr<EventPublisher> publisher,
                              std::shared_ptr<ImageFramePublisher> frame_publisher = {});

        ImageSnapshot create(const std::vector<unsigned char> &encoded_image);

        std::vector<ImageInfo> list() const;

        ImageSnapshot get(const std::string &id) const;

        RenderedFrame render_current(const std::string &id) const;

        nlohmann::json apply(const std::string &id, const nlohmann::json &operation);

    private:
        struct ImageState {
            cv::Mat pixels;
            std::uint64_t version;
        };

        static nlohmann::json event_for(const std::string &id, std::uint64_t version,
                                        const nlohmann::json &operation);

        void publish_frame(const std::string &id, std::uint64_t version,
                           const std::vector<unsigned char> &jpeg) const;

        std::shared_ptr<EventPublisher> publisher_;
        std::shared_ptr<ImageFramePublisher> frame_publisher_;
        RenderService render_service_;
        mutable std::mutex mutex_;
        std::unordered_map<std::string, ImageState> images_;
        std::vector<std::string> image_order_;
        std::uint64_t next_id_ = 1;
    };
} // namespace app

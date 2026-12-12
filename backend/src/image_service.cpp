#include "app/image_service.hpp"
#include "app/logging.hpp"

#include <opencv2/imgcodecs.hpp>
#include <opencv2/imgproc.hpp>

#include <algorithm>
#include <cctype>
#include <stdexcept>
#include <utility>

namespace app {
    namespace {
        constexpr int kMaxDimension = 10000;
        constexpr std::int64_t kMaxPixels = 40'000'000;
        constexpr int kMaxThickness = 100;
        constexpr int kMaxBrightnessDelta = 255;

        std::string required_string(const nlohmann::json &value, const char *key) {
            if (!value.contains(key) || !value.at(key).is_string()) {
                throw std::invalid_argument(std::string("Field '") + key + "' must be a string");
            }
            return value.at(key).get<std::string>();
        }

        int required_integer(const nlohmann::json &value, const char *key) {
            if (!value.contains(key) || !value.at(key).is_number_integer()) {
                throw std::invalid_argument(std::string("Field '") + key + "' must be an integer");
            }
            return value.at(key).get<int>();
        }

        cv::Scalar parse_color(const std::string &color) {
            if (color.size() != 7 || color.front() != '#') {
                throw std::invalid_argument("Field 'color' must use #RRGGBB format");
            }
            if (!std::all_of(color.begin() + 1, color.end(), [](unsigned char digit) {
                return std::isxdigit(digit) != 0;
            })) {
                throw std::invalid_argument("Field 'color' must use #RRGGBB format");
            }
            try {
                const auto red = std::stoi(color.substr(1, 2), nullptr, 16);
                const auto green = std::stoi(color.substr(3, 2), nullptr, 16);
                const auto blue = std::stoi(color.substr(5, 2), nullptr, 16);
                return {static_cast<double>(blue), static_cast<double>(green), static_cast<double>(red)};
            } catch (const std::exception &) {
                throw std::invalid_argument("Field 'color' must use #RRGGBB format");
            }
        }
    } // namespace

    ImageService::ImageService(std::shared_ptr<EventPublisher> publisher,
                               std::shared_ptr<ImageFramePublisher> frame_publisher)
        : publisher_(std::move(publisher)), frame_publisher_(std::move(frame_publisher)) {
        if (!publisher_) {
            throw std::invalid_argument("An event publisher is required");
        }
    }

    ImageSnapshot ImageService::create(const std::vector<unsigned char> &encoded_image) {
        if (encoded_image.empty()) {
            throw std::invalid_argument("Image upload is empty");
        }

        const cv::Mat pixels = cv::imdecode(encoded_image, cv::IMREAD_COLOR);
        if (pixels.empty()) {
            throw std::invalid_argument("The upload is not a supported PNG or JPEG image");
        }
        if (pixels.cols > kMaxDimension || pixels.rows > kMaxDimension ||
            static_cast<std::int64_t>(pixels.cols) * pixels.rows > kMaxPixels) {
            throw std::invalid_argument("Image dimensions must not exceed 10000 per side or 40 megapixels");
        }
        const auto jpeg = render_service_.render_jpeg(pixels);

        std::lock_guard lock(mutex_);
        const auto id = std::to_string(next_id_++);
        const nlohmann::json event = {
            {"type", "image.created"}, {"imageId", id}, {"version", 1},
            {"width", pixels.cols}, {"height", pixels.rows}
        };
        images_.emplace(id, ImageState{pixels.clone(), 1});
        image_order_.push_back(id);
        try {
            publisher_->publish("image." + id, event.dump());
            publisher_->publish("image.catalog", event.dump());
        } catch (...) {
            images_.erase(id);
            image_order_.pop_back();
            log(LogLevel::error, "image", "event publish failed; image creation rolled back id=" + id);
            throw;
        }
        publish_frame(id, 1, jpeg);
        log(LogLevel::info, "image", "created id=" + id + " version=1 size=" +
                                     std::to_string(pixels.cols) + "x" + std::to_string(pixels.rows));
        return {id, 1, pixels.clone()};
    }

    std::vector<ImageInfo> ImageService::list() const {
        std::lock_guard lock(mutex_);
        std::vector<ImageInfo> result;
        result.reserve(image_order_.size());
        for (auto image = image_order_.rbegin(); image != image_order_.rend(); ++image) {
            const auto state = images_.find(*image);
            if (state != images_.end()) {
                result.push_back({
                    *image, state->second.version,
                    state->second.pixels.cols, state->second.pixels.rows
                });
            }
        }
        return result;
    }

    ImageSnapshot ImageService::get(const std::string &id) const {
        std::lock_guard lock(mutex_);
        const auto image = images_.find(id);
        if (image == images_.end()) {
            throw std::out_of_range("Image not found");
        }
        return {id, image->second.version, image->second.pixels.clone()};
    }

    RenderedFrame ImageService::render_current(const std::string &id) const {
        const auto snapshot = get(id);
        return {snapshot.version, render_service_.render_jpeg(snapshot.pixels)};
    }

    nlohmann::json ImageService::apply(const std::string &id, const nlohmann::json &operation) {
        if (!operation.is_object() || !operation.contains("type") || !operation.at("type").is_string()) {
            throw std::invalid_argument("Operation must be an object with a string 'type'");
        }

        std::lock_guard lock(mutex_);
        auto image = images_.find(id);
        if (image == images_.end()) {
            throw std::out_of_range("Image not found");
        }

        cv::Mat updated = image->second.pixels.clone();
        const auto type = operation.at("type").get<std::string>();
        log(LogLevel::info, "image", "applying operation id=" + id + " type=" + type +
                                     " current_version=" + std::to_string(image->second.version));
        if (type == "line") {
            const int x1 = required_integer(operation, "x1");
            const int y1 = required_integer(operation, "y1");
            const int x2 = required_integer(operation, "x2");
            const int y2 = required_integer(operation, "y2");
            const int thickness = operation.value("thickness", 3);
            if (x1 < 0 || y1 < 0 || x2 < 0 || y2 < 0 ||
                x1 >= updated.cols || x2 >= updated.cols || y1 >= updated.rows || y2 >= updated.rows) {
                throw std::invalid_argument("Line coordinates must be within the image");
            }
            if (thickness < 1 || thickness > kMaxThickness) {
                throw std::invalid_argument("Line thickness must be between 1 and 100");
            }
            cv::line(updated, {x1, y1}, {x2, y2}, parse_color(required_string(operation, "color")),
                     thickness, cv::LINE_AA);
        } else if (type == "grayscale") {
            cv::cvtColor(updated, updated, cv::COLOR_BGR2GRAY);
            cv::cvtColor(updated, updated, cv::COLOR_GRAY2BGR);
        } else if (type == "brightness") {
            const int delta = required_integer(operation, "delta");
            if (delta < -kMaxBrightnessDelta || delta > kMaxBrightnessDelta) {
                throw std::invalid_argument("Brightness delta must be between -255 and 255");
            }
            updated.convertTo(updated, -1, 1, delta);
        } else {
            throw std::invalid_argument("Supported operation types are line, grayscale, and brightness");
        }

        const auto jpeg = render_service_.render_jpeg(updated);
        const auto version = image->second.version + 1;
        const auto event = event_for(id, version, operation);
        cv::Mat previous = image->second.pixels;
        image->second.pixels = std::move(updated);
        image->second.version = version;
        try {
            publisher_->publish("image." + id, event.dump());
        } catch (...) {
            image->second.pixels = std::move(previous);
            image->second.version = version - 1;
            log(LogLevel::error, "image", "event publish failed; update rolled back id=" + id +
                                          " version=" + std::to_string(version));
            throw;
        }
        publish_frame(id, version, jpeg);
        log(LogLevel::info, "image", "updated id=" + id + " type=" + type +
                                     " version=" + std::to_string(version));
        return {{"id", id}, {"version", version}, {"operation", operation}};
    }

    void ImageService::publish_frame(const std::string &id, std::uint64_t version,
                                     const std::vector<unsigned char> &jpeg) const {
        if (!frame_publisher_) return;
        try {
            frame_publisher_->publish_image_frame(id, version, jpeg);
        } catch (const std::exception &error) {
            log(LogLevel::warning, "image",
                std::string("JPEG frame delivery failed id=") + id + " version=" + std::to_string(version) + " reason="
                + error.what());
        } catch (...) {
            log(LogLevel::warning, "image",
                std::string("JPEG frame delivery failed id=") + id + " version=" + std::to_string(version));
        }
    }

    nlohmann::json ImageService::event_for(const std::string &id, std::uint64_t version,
                                           const nlohmann::json &operation) {
        return {
            {"type", "image.changed"}, {"imageId", id}, {"version", version},
            {"operation", operation}
        };
    }
} // namespace app

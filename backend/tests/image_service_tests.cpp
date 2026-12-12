#include "app/image_service.hpp"
#include "app/image_frame_publisher.hpp"

#include <opencv2/imgcodecs.hpp>

#include <cassert>
#include <stdexcept>
#include <string>
#include <vector>

namespace {
    class RecordingPublisher final : public app::EventPublisher {
    public:
        void publish(const std::string &routing_key, const std::string &payload) override {
            routes.push_back(routing_key);
            events.push_back(nlohmann::json::parse(payload));
        }

        std::vector<std::string> routes;
        std::vector<nlohmann::json> events;
    };

    class FailingPublisher final : public app::EventPublisher {
    public:
        void publish(const std::string &, const std::string &) override {
            if (publish_count_++ >= 2) throw std::runtime_error("broker unavailable");
        }

    private:
        int publish_count_ = 0;
    };

    class RecordingFramePublisher final : public app::ImageFramePublisher {
    public:
        struct Frame {
            std::string image_id;
            std::uint64_t version;
            std::vector<unsigned char> jpeg;
        };

        void publish_image_frame(const std::string &image_id, std::uint64_t version,
                                 const std::vector<unsigned char> &jpeg) override {
            frames.push_back({image_id, version, jpeg});
        }

        std::vector<Frame> frames;
    };

    std::vector<unsigned char> encoded_test_image() {
        cv::Mat image(32, 32, CV_8UC3, cv::Scalar(10, 20, 30));
        std::vector<unsigned char> encoded;
        cv::imencode(".png", image, encoded);
        return encoded;
    }
} // namespace

int main() {
    auto publisher = std::make_shared<RecordingPublisher>();
    auto frame_publisher = std::make_shared<RecordingFramePublisher>();
    app::ImageService service(publisher, frame_publisher);
    const auto created = service.create(encoded_test_image());
    assert(created.id == "1");
    assert(created.version == 1);
    assert(publisher->events.size() == 2);
    assert(publisher->routes[0] == "image.1");
    assert(publisher->routes[1] == "image.catalog");
    const auto listed = service.list();
    assert(listed.size() == 1 && listed.front().id == created.id);
    assert(listed.front().width == 32 && listed.front().height == 32);
    assert(frame_publisher->frames.size() == 1);
    assert(frame_publisher->frames.back().image_id == created.id);
    assert(frame_publisher->frames.back().version == 1);
    assert(frame_publisher->frames.back().jpeg.size() > 2);
    assert(frame_publisher->frames.back().jpeg[0] == 0xff &&
           frame_publisher->frames.back().jpeg[1] == 0xd8);
    const auto rendered = cv::imdecode(frame_publisher->frames.back().jpeg, cv::IMREAD_COLOR);
    assert(!rendered.empty() && rendered.cols == 32 && rendered.rows == 32);

    const auto changed = service.apply(created.id, {{"type", "brightness"}, {"delta", 12}});
    assert(changed.at("version") == 2);
    assert(publisher->events.back().at("version") == 2);
    assert(frame_publisher->frames.back().version == 2);
    assert(publisher->routes.back() == "image.1");
    const auto bright_pixel = service.get(created.id).pixels.at<cv::Vec3b>(0, 0);
    assert(bright_pixel[0] == 22 && bright_pixel[1] == 32 && bright_pixel[2] == 42);

    service.apply(created.id, {{"type", "grayscale"}});
    assert(frame_publisher->frames.back().version == 3);
    const auto gray_pixel = service.get(created.id).pixels.at<cv::Vec3b>(0, 0);
    assert(gray_pixel[0] == gray_pixel[1] && gray_pixel[1] == gray_pixel[2]);
    service.apply(created.id, {
                      {"type", "line"}, {"x1", 1}, {"y1", 1},
                      {"x2", 20}, {"y2", 1}, {"color", "#FF0000"},
                      {"thickness", 1}
                  });
    assert(frame_publisher->frames.back().version == 4);
    const auto line_pixel = service.get(created.id).pixels.at<cv::Vec3b>(1, 10);
    assert(line_pixel[2] > 200);

    const auto before_bad_operation = service.get(created.id);
    bool rejected = false;
    try {
        service.apply(created.id, {
                          {"type", "line"}, {"x1", 0}, {"y1", 0},
                          {"x2", 99}, {"y2", 1}, {"color", "#FFFFFF"}
                      });
    } catch (const std::invalid_argument &) {
        rejected = true;
    }
    assert(rejected);
    assert(service.get(created.id).version == before_bad_operation.version);
    assert(service.list().front().version == before_bad_operation.version);
    assert(publisher->events.size() == 5);
    assert(frame_publisher->frames.size() == 4);

    const auto second = service.create(encoded_test_image());
    assert(second.id == "2");
    const auto all_images = service.list();
    assert(all_images.size() == 2);
    assert(all_images[0].id == second.id && all_images[1].id == created.id);

    app::ImageService unavailable(std::make_shared<FailingPublisher>());
    const auto rollback_image = unavailable.create(encoded_test_image());
    rejected = false;
    try {
        unavailable.apply(rollback_image.id, {{"type", "grayscale"}});
    } catch (const std::runtime_error &) {
        rejected = true;
    }
    assert(rejected);
    assert(unavailable.get(rollback_image.id).version == 1);
}

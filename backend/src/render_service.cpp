#include "app/render_service.hpp"

#include <opencv2/imgcodecs.hpp>

#include <stdexcept>

namespace app {

std::vector<unsigned char> RenderService::render_jpeg(const cv::Mat& pixels) const {
    if (pixels.empty()) {
        throw std::invalid_argument("Cannot render an empty image");
    }

    std::vector<unsigned char> jpeg;
    if (!cv::imencode(".jpg", pixels, jpeg, {cv::IMWRITE_JPEG_QUALITY, 85})) {
        throw std::runtime_error("Unable to encode image as JPEG");
    }
    return jpeg;
}

}  // namespace app

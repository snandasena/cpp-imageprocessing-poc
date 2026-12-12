#pragma once

#include <opencv2/core.hpp>

#include <cstdint>
#include <vector>

namespace app {

struct RenderedFrame {
    std::uint64_t version;
    std::vector<unsigned char> jpeg;
};

class RenderService {
public:
    std::vector<unsigned char> render_jpeg(const cv::Mat& pixels) const;
};

}  // namespace app

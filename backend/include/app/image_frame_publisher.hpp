#pragma once

#include <cstdint>
#include <string>
#include <vector>

namespace app {

class ImageFramePublisher {
public:
    virtual ~ImageFramePublisher() = default;
    virtual void publish_image_frame(const std::string& image_id, std::uint64_t version,
                                     const std::vector<unsigned char>& jpeg) = 0;
};

}  // namespace app

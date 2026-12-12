#pragma once

#include <chrono>
#include <ctime>
#include <iomanip>
#include <iostream>
#include <ostream>
#include <syncstream>
#include <string_view>

namespace app {

enum class LogLevel { info, warning, error };

inline void log(LogLevel level, std::string_view component, std::string_view message) {
    const auto now = std::chrono::system_clock::now();
    const auto epoch_milliseconds = std::chrono::duration_cast<std::chrono::milliseconds>(
        now.time_since_epoch());
    const auto milliseconds = epoch_milliseconds.count() % 1000;
    const auto timestamp = std::chrono::system_clock::to_time_t(now);
    std::tm utc{};
#if defined(_WIN32)
    gmtime_s(&utc, &timestamp);
#else
    gmtime_r(&timestamp, &utc);
#endif

    const char* level_name = "INFO";
    if (level == LogLevel::warning) level_name = "WARN";
    if (level == LogLevel::error) level_name = "ERROR";

    std::osyncstream output(std::clog);
    output << std::put_time(&utc, "%Y-%m-%dT%H:%M:%S") << '.' << std::setw(3)
           << std::setfill('0') << milliseconds << "Z [" << level_name << "] ["
           << component << "] " << message << '\n';
}

}  // namespace app

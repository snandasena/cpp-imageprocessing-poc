cmake_minimum_required(VERSION 3.22)
project(cpp_rest_example VERSION 0.1.0 LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

include(CTest)
find_package(Threads REQUIRED)
find_package(OpenCV REQUIRED COMPONENTS core imgproc imgcodecs)
find_package(nlohmann_json 3.11 CONFIG REQUIRED)

set(HTTPLIB_COMPILE OFF CACHE BOOL "" FORCE)
set(HTTPLIB_INSTALL OFF CACHE BOOL "" FORCE)
set(HTTPLIB_TEST OFF CACHE BOOL "" FORCE)
add_subdirectory(cpp-httplib EXCLUDE_FROM_ALL)

set(ENABLE_SSL_SUPPORT ON CACHE BOOL "" FORCE)
set(BUILD_SHARED_LIBS OFF CACHE BOOL "" FORCE)
set(BUILD_STATIC_LIBS ON CACHE BOOL "" FORCE)
set(INSTALL_STATIC_LIBS ON CACHE BOOL "" FORCE)
set(BUILD_EXAMPLES OFF CACHE BOOL "" FORCE)
set(BUILD_TOOLS OFF CACHE BOOL "" FORCE)
set(BUILD_API_DOCS OFF CACHE BOOL "" FORCE)
set(RUN_SYSTEM_TESTS OFF CACHE BOOL "" FORCE)
add_subdirectory(rabbitmq-c EXCLUDE_FROM_ALL)

add_executable(cpp_rest_example
    backend/src/http_server.cpp
    backend/src/image_service.cpp
    backend/src/main.cpp
    backend/src/rabbit_event_publisher.cpp
    backend/src/render_service.cpp
    backend/src/websocket_image_stream.cpp
)
target_include_directories(cpp_rest_example PRIVATE backend/include ${OpenCV_INCLUDE_DIRS})
target_link_libraries(cpp_rest_example
    PRIVATE
        httplib::httplib
        nlohmann_json::nlohmann_json
        rabbitmq-static
        Threads::Threads
        ${OpenCV_LIBS}
)

if(BUILD_TESTING)
    add_executable(image_service_tests
        backend/src/image_service.cpp
        backend/src/render_service.cpp
        backend/tests/image_service_tests.cpp
    )
    target_include_directories(image_service_tests PRIVATE backend/include ${OpenCV_INCLUDE_DIRS})
    target_link_libraries(image_service_tests
        PRIVATE
            nlohmann_json::nlohmann_json
            Threads::Threads
            ${OpenCV_LIBS}
    )
    add_test(NAME image_service_tests COMMAND image_service_tests)
endif()

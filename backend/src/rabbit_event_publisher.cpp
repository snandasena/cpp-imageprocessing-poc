#include "app/rabbit_event_publisher.hpp"
#include "app/logging.hpp"

#include <rabbitmq-c/amqp.h>
#include <rabbitmq-c/tcp_socket.h>

#include <charconv>
#include <cstdlib>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>

namespace app {
namespace {

std::string env_or(const char* name, const char* fallback) {
    const char* value = std::getenv(name);
    std::string result = value && *value ? value : fallback;
    while (!result.empty() && (result.back() == '\r' || result.back() == '\n')) {
        result.pop_back();
    }
    return result.empty() ? fallback : result;
}

int parse_port(const std::string& value) {
    const auto first = value.find_first_not_of(" \t\r\n");
    const auto last = value.find_last_not_of(" \t\r\n");
    if (first == std::string::npos) {
        throw std::runtime_error("AMQP_PORT must be a valid TCP port from 1 to 65535");
    }

    const std::string_view text(value.data() + first, last - first + 1);
    int port = 0;
    const auto [end, error] = std::from_chars(text.data(), text.data() + text.size(), port);
    if (error != std::errc{} || end != text.data() + text.size() || port < 1 || port > 65535) {
        throw std::runtime_error("AMQP_PORT must be a valid TCP port from 1 to 65535");
    }
    return port;
}

std::string amqp_error(const char* action, const amqp_rpc_reply_t& reply) {
    std::string message(action);
    message += " failed";
    if (reply.reply_type == AMQP_RESPONSE_LIBRARY_EXCEPTION) {
        message += ": ";
        message += amqp_error_string2(reply.library_error);
    } else if (reply.reply_type == AMQP_RESPONSE_SERVER_EXCEPTION &&
               reply.reply.id == AMQP_CHANNEL_CLOSE_METHOD) {
        const auto* close = static_cast<amqp_channel_close_t*>(reply.reply.decoded);
        message += ": ";
        message.append(static_cast<const char*>(close->reply_text.bytes), close->reply_text.len);
    } else if (reply.reply_type == AMQP_RESPONSE_SERVER_EXCEPTION &&
               reply.reply.id == AMQP_CONNECTION_CLOSE_METHOD) {
        const auto* close = static_cast<amqp_connection_close_t*>(reply.reply.decoded);
        message += ": ";
        message.append(static_cast<const char*>(close->reply_text.bytes), close->reply_text.len);
    }
    return message;
}

class Connection {
public:
    explicit Connection(const RabbitConfig& config) : connection_(amqp_new_connection()) {
        if (!connection_) {
            throw std::runtime_error("Unable to allocate RabbitMQ connection");
        }
        socket_ = amqp_tcp_socket_new(connection_);
        if (!socket_) {
            amqp_destroy_connection(connection_);
            connection_ = nullptr;
            throw std::runtime_error("Unable to create RabbitMQ TCP socket");
        }
        const auto status = amqp_socket_open(socket_, config.host.c_str(), config.port);
        if (status != AMQP_STATUS_OK) {
            const auto message = std::string("Unable to connect to RabbitMQ: ") + amqp_error_string2(status);
            close();
            throw std::runtime_error(message);
        }
        const auto login = amqp_login(connection_, config.virtual_host.c_str(), 0, 131072, 0,
                                      AMQP_SASL_METHOD_PLAIN, config.username.c_str(),
                                      config.password.c_str());
        if (login.reply_type != AMQP_RESPONSE_NORMAL) {
            const auto message = amqp_error("RabbitMQ login", login);
            close();
            throw std::runtime_error(message);
        }
        connection_open_ = true;
        amqp_channel_open(connection_, 1);
        const auto channel = amqp_get_rpc_reply(connection_);
        if (channel.reply_type != AMQP_RESPONSE_NORMAL) {
            const auto message = amqp_error("Opening RabbitMQ channel", channel);
            close();
            throw std::runtime_error(message);
        }
        channel_open_ = true;
    }

    ~Connection() { close(); }
    Connection(const Connection&) = delete;
    Connection& operator=(const Connection&) = delete;

    amqp_connection_state_t get() const { return connection_; }

private:
    void close() {
        if (connection_) {
            if (channel_open_) {
                amqp_channel_close(connection_, 1, AMQP_REPLY_SUCCESS);
                channel_open_ = false;
            }
            if (connection_open_) {
                amqp_connection_close(connection_, AMQP_REPLY_SUCCESS);
                connection_open_ = false;
            }
            amqp_destroy_connection(connection_);
            connection_ = nullptr;
        }
    }

    amqp_connection_state_t connection_ = nullptr;
    amqp_socket_t* socket_ = nullptr;
    bool connection_open_ = false;
    bool channel_open_ = false;
};

}  // namespace

RabbitConfig RabbitConfig::from_environment() {
    const auto port_text = env_or("AMQP_PORT", "5672");
    const int port = parse_port(port_text);
    return {env_or("AMQP_HOST", "127.0.0.1"), port,
            env_or("AMQP_USER", "devuser"), env_or("AMQP_PASSWORD", "devpassword"),
            env_or("AMQP_VHOST", "/"), env_or("AMQP_EXCHANGE", "amq.topic")};
}

RabbitEventPublisher::RabbitEventPublisher(RabbitConfig config) : config_(std::move(config)) {}

void RabbitEventPublisher::publish(const std::string& routing_key, const std::string& payload) {
    log(LogLevel::info, "rabbitmq", "publishing exchange=" + config_.exchange +
                                         " routing_key=" + routing_key +
                                         " bytes=" + std::to_string(payload.size()));
    try {
        Connection connection(config_);
        amqp_basic_properties_t properties{};
        properties._flags = AMQP_BASIC_CONTENT_TYPE_FLAG | AMQP_BASIC_DELIVERY_MODE_FLAG;
        properties.content_type = amqp_cstring_bytes("application/json");
        properties.delivery_mode = 1;
        const auto status = amqp_basic_publish(connection.get(), 1, amqp_cstring_bytes(config_.exchange.c_str()),
                                               amqp_cstring_bytes(routing_key.c_str()), 0, 0, &properties,
                                               amqp_cstring_bytes(payload.c_str()));
        if (status != AMQP_STATUS_OK) {
            throw std::runtime_error(std::string("Publishing RabbitMQ event failed: ") +
                                     amqp_error_string2(status));
        }
        log(LogLevel::info, "rabbitmq", "published routing_key=" + routing_key);
    } catch (const std::exception& error) {
        log(LogLevel::error, "rabbitmq", error.what());
        throw;
    }
}

}  // namespace app

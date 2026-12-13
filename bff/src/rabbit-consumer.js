import amqp from "amqplib";

export function startRabbitConsumer(config, onEvent, onConnectionChange) {
    let connection;
    let channel;
    let retryTimer;
    let stopped = false;
    let connected = false;
    let retryAttempt = 0;

    function setConnected(value) {
        if (connected === value) return;
        connected = value;
        onConnectionChange(value);
    }

    function scheduleReconnect() {
        if (stopped || retryTimer) return;
        const delay = Math.min(30_000, 1_000 * (2 ** retryAttempt));
        retryAttempt = Math.min(retryAttempt + 1, 5);
        console.warn(`[bff] RabbitMQ reconnect scheduled in ${delay}ms`);
        retryTimer = setTimeout(() => {
            retryTimer = undefined;
            void connect();
        }, delay);
        retryTimer.unref();
    }

    async function connect() {
        if (stopped) return;
        try {
            connection = await amqp.connect(config.amqp);
            connection.on("error", (error) => {
                console.error("[bff] RabbitMQ connection error", error);
            });
            connection.on("close", () => {
                setConnected(false);
                scheduleReconnect();
            });

            const consumerChannel = await connection.createChannel();
            channel = consumerChannel;
            consumerChannel.on("error", (error) => {
                console.error("[bff] RabbitMQ channel error", error);
            });
            await consumerChannel.assertExchange(config.exchange, "topic", {durable: true});
            const queue = await consumerChannel.assertQueue("", {exclusive: true, autoDelete: true});
            await consumerChannel.bindQueue(queue.queue, config.exchange, "image.*");
            await consumerChannel.consume(queue.queue, (message) => {
                if (!message) return;
                try {
                    const event = JSON.parse(message.content.toString("utf8"));
                    onEvent(message.fields.routingKey, event);
                } catch (error) {
                    console.error("[bff] Dropping invalid RabbitMQ event", {
                        routingKey: message.fields.routingKey,
                        error,
                    });
                } finally {
                    try {
                        consumerChannel.ack(message);
                    } catch (error) {
                        console.warn("[bff] Unable to acknowledge RabbitMQ event", error);
                    }
                }
            });
            retryAttempt = 0;
            setConnected(true);
            console.info("[bff] RabbitMQ event consumer connected", {exchange: config.exchange});
        } catch (error) {
            console.error("[bff] Unable to connect RabbitMQ event consumer", error);
            setConnected(false);
            if (connection) {
                try {
                    await connection.close();
                } catch (closeError) {
                    console.warn("[bff] Error closing failed RabbitMQ connection", closeError);
                }
                connection = undefined;
                channel = undefined;
            }
            scheduleReconnect();
        }
    }

    void connect();

    return {
        get connected() {
            return connected;
        },
        async close() {
            stopped = true;
            if (retryTimer) clearTimeout(retryTimer);
            if (connection) {
                try {
                    await connection.close();
                } catch (error) {
                    console.warn("[bff] Error closing RabbitMQ connection", error);
                }
            }
            connection = undefined;
            channel = undefined;
            setConnected(false);
        },
    };
}

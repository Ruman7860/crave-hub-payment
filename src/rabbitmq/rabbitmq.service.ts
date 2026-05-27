import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as amqp from 'amqp-connection-manager';
import { ChannelWrapper, AmqpConnectionManager } from 'amqp-connection-manager';
import { Channel, ConsumeMessage } from 'amqplib';
import { EXCHANGE_NAME, EventEnvelope } from './events/event-types';

const DLX_EXCHANGE = 'cravehub.events.dlx';

@Injectable()
export class RabbitmqService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RabbitmqService.name);
  private connection: AmqpConnectionManager;
  private channelWrapper: ChannelWrapper;

  constructor(private readonly configService: ConfigService) {}

  async onModuleInit() {
    await this.connect();
  }

  async onModuleDestroy() {
    try {
      await this.channelWrapper?.close();
      await this.connection?.close();
      this.logger.log('RabbitMQ connection closed');
    } catch (error) {
      this.logger.error('Error closing RabbitMQ connection', error);
    }
  }

  async connect() {
    const rabbitmqUrl = this.configService.get<string>(
      'RABBITMQ_URL',
      'amqp://guest:guest@localhost:5672',
    );

    this.connection = amqp.connect([rabbitmqUrl]);

    this.connection.on('connect', () => {
      this.logger.log('RabbitMQ connected');
    });

    this.connection.on('disconnect', (err) => {
      this.logger.error('RabbitMQ disconnected', err);
    });

    this.channelWrapper = this.connection.createChannel({
      json: true,
      setup: async (channel: Channel) => {
        // Main exchange (topic)
        await channel.assertExchange(EXCHANGE_NAME, 'topic', {
          durable: true,
        });

        // Dead letter exchange
        await channel.assertExchange(DLX_EXCHANGE, 'topic', {
          durable: true,
        });

        // Dead letter queue
        await channel.assertQueue('cravehub.events.dlq', {
          durable: true,
        });
        await channel.bindQueue(
          'cravehub.events.dlq',
          DLX_EXCHANGE,
          '#',
        );

        this.logger.log('RabbitMQ channels and exchanges set up');
      },
    });

    await this.channelWrapper.waitForConnect();
  }

  async publish(routingKey: string, event: EventEnvelope) {
    try {
      await this.channelWrapper.publish(EXCHANGE_NAME, routingKey, event, {
        persistent: true,
        contentType: 'application/json',
      });
      this.logger.log(
        `Published event ${event.eventType} with routing key ${routingKey}`,
      );
    } catch (error) {
      this.logger.error(
        `Failed to publish event ${event.eventType}`,
        error,
      );
      throw error;
    }
  }

  async subscribe(
    queueName: string,
    routingKey: string,
    handler: (event: EventEnvelope) => Promise<void>,
  ) {
    await this.channelWrapper.addSetup(async (channel: Channel) => {
      // Assert queue with DLQ support
      await channel.assertQueue(queueName, {
        durable: true,
        arguments: {
          'x-dead-letter-exchange': DLX_EXCHANGE,
          'x-dead-letter-routing-key': `dlq.${routingKey}`,
        },
      });

      // Bind queue to exchange with routing key
      await channel.bindQueue(queueName, EXCHANGE_NAME, routingKey);

      // Set prefetch to 1 for fair dispatch
      await channel.prefetch(1);

      // Consume messages
      await channel.consume(queueName, async (msg: ConsumeMessage | null) => {
        if (!msg) return;

        try {
          const event: EventEnvelope = JSON.parse(msg.content.toString());
          this.logger.log(
            `Received event ${event.eventType} from queue ${queueName}`,
          );

          await handler(event);
          channel.ack(msg);

          this.logger.log(
            `Successfully processed event ${event.eventType}`,
          );
        } catch (error) {
          this.logger.error(
            `Failed to process message from queue ${queueName}`,
            error,
          );
          // Nack without requeue - will go to DLQ
          channel.nack(msg, false, false);
        }
      });

      this.logger.log(
        `Subscribed to queue ${queueName} with routing key ${routingKey}`,
      );
    });
  }
}

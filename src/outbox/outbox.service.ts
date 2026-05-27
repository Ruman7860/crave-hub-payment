import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { PrismaService } from 'prisma/prisma.service';
import { RabbitmqService } from '../rabbitmq/rabbitmq.service';
import { EventEnvelope, EventTypes, RoutingKeys } from '../rabbitmq/events/event-types';
import { v4 as uuidv4 } from 'uuid';

const MAX_RETRIES = 5;
const POLL_INTERVAL = 5000;
const BATCH_SIZE = 10;

@Injectable()
export class OutboxService {
  private readonly logger = new Logger(OutboxService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly rabbitmqService: RabbitmqService,
  ) {}

  @Interval(POLL_INTERVAL)
  async processOutboxEvents() {
    const pendingEvents = await this.prisma.outboxEvent.findMany({
      where: { status: 'PENDING' },
      orderBy: { createdAt: 'asc' },
      take: BATCH_SIZE,
    });

    if (pendingEvents.length === 0) return;

    this.logger.log(`Processing ${pendingEvents.length} outbox events`);

    for (const event of pendingEvents) {
      try {
        const routingKey = this.getRoutingKey(event.eventType);

        const envelope: EventEnvelope = {
          eventId: event.id,
          eventType: event.eventType,
          version: 1,
          timestamp: new Date().toISOString(),
          payload: event.payload,
        };

        await this.rabbitmqService.publish(routingKey, envelope);

        await this.prisma.outboxEvent.update({
          where: { id: event.id },
          data: {
            status: 'PUBLISHED',
            processedAt: new Date(),
          },
        });

        this.logger.log(
          `Outbox event ${event.id} published successfully`,
        );
      } catch (error) {
        this.logger.error(
          `Failed to publish outbox event ${event.id}`,
          error,
        );

        const newRetryCount = event.retryCount + 1;
        const newStatus =
          newRetryCount >= MAX_RETRIES ? 'FAILED' : 'PENDING';

        await this.prisma.outboxEvent.update({
          where: { id: event.id },
          data: {
            retryCount: newRetryCount,
            status: newStatus,
          },
        });

        if (newStatus === 'FAILED') {
          this.logger.error(
            `Outbox event ${event.id} permanently failed after ${MAX_RETRIES} retries`,
          );
        }
      }
    }
  }

  private getRoutingKey(eventType: string): string {
    switch (eventType) {
      case EventTypes.PAYMENT_SUCCESS:
        return RoutingKeys.PAYMENT_SUCCESS;
      case EventTypes.PAYMENT_FAILED:
        return RoutingKeys.PAYMENT_FAILED;
      case EventTypes.REFUND_COMPLETED:
        return RoutingKeys.REFUND_COMPLETED;
      default:
        this.logger.warn(`Unknown event type: ${eventType}, using generic routing key`);
        return `payment.${eventType.toLowerCase()}`;
    }
  }
}

import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PrismaService } from 'prisma/prisma.service';
import { RabbitmqService } from '../rabbitmq.service';
import { ProcessedEventsService } from '../../processed-events/processed-events.service';
import { PaymentProviderFactory } from '../../providers/payment-provider.factory';
import {
  EventEnvelope,
  EventTypes,
  RoutingKeys,
} from '../events/event-types';
import { v4 as uuidv4 } from 'uuid';

const ORDER_CANCELLED_QUEUE = 'payment-service.order.cancelled';

@Injectable()
export class OrderEventConsumer implements OnModuleInit {
  private readonly logger = new Logger(OrderEventConsumer.name);

  constructor(
    private readonly rabbitmqService: RabbitmqService,
    private readonly prisma: PrismaService,
    private readonly processedEventsService: ProcessedEventsService,
    private readonly providerFactory: PaymentProviderFactory,
  ) { }

  async onModuleInit() {
    await this.rabbitmqService.subscribe(
      ORDER_CANCELLED_QUEUE,
      RoutingKeys.ORDER_CANCELLED,
      this.handleOrderCancelled.bind(this),
    );

    this.logger.log('OrderEventConsumer subscribed to ORDER_CANCELLED events');
  }

  private async handleOrderCancelled(event: EventEnvelope) {
    this.logger.log(
      `Processing ORDER_CANCELLED event: ${event.eventId}`,
    );

    // Idempotency check
    const isProcessed = await this.processedEventsService.isProcessed(
      event.eventId,
    );

    if (isProcessed) {
      this.logger.warn(
        `Event ${event.eventId} already processed, skipping`,
      );
      return;
    }

    const { orderId } = event.payload;

    // Find payment by orderId
    const payment = await this.prisma.payment.findUnique({
      where: { orderId },
    });

    if (!payment) {
      this.logger.warn(`No payment found for cancelled order: ${orderId}`);
      await this.processedEventsService.markProcessed(
        event.eventId,
        EventTypes.ORDER_CANCELLED,
      );
      return;
    }

    // If payment is CAPTURED, initiate refund
    if (payment.status === 'CAPTURED' && payment.providerPaymentId) {
      this.logger.log(
        `Initiating refund for captured payment: ${payment.id}`,
      );

      const provider = this.providerFactory.getProvider(payment.provider);

      try {
        const refundResult = await provider.createRefund({
          providerPaymentId: payment.providerPaymentId,
          amount: payment.amount,
          reason: 'Order cancelled',
        });

        // Create refund record and outbox event in a transaction
        const refundId = uuidv4();

        await this.prisma.$transaction([
          this.prisma.refund.create({
            data: {
              id: refundId,
              paymentId: payment.id,
              providerRefundId: refundResult.providerRefundId,
              amount: payment.amount,
              reason: 'Order cancelled',
              status: 'PROCESSED',
              processedAt: new Date(),
            },
          }),
          this.prisma.payment.update({
            where: { id: payment.id },
            data: { status: 'REFUNDED' },
          }),
          this.prisma.outboxEvent.create({
            data: {
              id: uuidv4(),
              eventType: EventTypes.REFUND_COMPLETED,
              aggregateId: orderId,
              payload: {
                orderId,
                paymentId: payment.id,
                refundId,
                amount: payment.amount,
              },
            },
          }),
          this.prisma.processedEvent.create({
            data: {
              eventId: event.eventId,
              eventType: EventTypes.ORDER_CANCELLED,
            },
          }),
        ]);

        this.logger.log(
          `Refund completed for payment: ${payment.id}, refundId: ${refundId}`,
        );
      } catch (error) {
        this.logger.error(
          `Failed to process refund for payment: ${payment.id}`,
          error,
        );
        throw error;
      }
    } else {
      // Payment not captured - just mark as failed/cancelled
      this.logger.log(
        `Payment ${payment.id} status is ${payment.status}, no refund needed`,
      );

      await this.prisma.$transaction([
        this.prisma.payment.update({
          where: { id: payment.id },
          data: { status: 'FAILED' },
        }),
        this.prisma.processedEvent.create({
          data: {
            eventId: event.eventId,
            eventType: EventTypes.ORDER_CANCELLED,
          },
        }),
      ]);
    }
  }
}

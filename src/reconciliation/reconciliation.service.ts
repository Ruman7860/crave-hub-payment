import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from 'prisma/prisma.service';
import { PaymentProviderFactory } from '../providers/payment-provider.factory';
import { EventTypes } from '../rabbitmq/events/event-types';
import { v4 as uuidv4 } from 'uuid';

const STALE_PAYMENT_MINUTES = 10;

@Injectable()
export class ReconciliationService {
  private readonly logger = new Logger(ReconciliationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly providerFactory: PaymentProviderFactory,
  ) {}

  @Cron('0 */15 * * *')
  async reconcilePendingPayments() {
    this.logger.log('Starting payment reconciliation');

    const cutoffTime = new Date(
      Date.now() - STALE_PAYMENT_MINUTES * 60 * 1000,
    );

    const pendingPayments = await this.prisma.payment.findMany({
      where: {
        status: 'PENDING',
        createdAt: { lt: cutoffTime },
        providerOrderId: { not: null },
      },
      take: 20,
    });

    if (pendingPayments.length === 0) {
      this.logger.log('No stale pending payments found');
      return;
    }

    this.logger.log(
      `Found ${pendingPayments.length} stale pending payments to reconcile`,
    );

    for (const payment of pendingPayments) {
      try {
        const provider = this.providerFactory.getProvider(payment.provider);
        const providerStatus = await provider.fetchPaymentStatus(
          payment.providerOrderId!,
        );

        this.logger.log(
          `Payment ${payment.id}: provider status = ${providerStatus.status}`,
        );

        if (providerStatus.status === 'paid') {
          // Payment was actually captured - update and create outbox event
          await this.prisma.$transaction([
            this.prisma.payment.update({
              where: { id: payment.id },
              data: {
                status: 'CAPTURED',
                providerPaymentId: providerStatus.providerPaymentId || null,
              },
            }),
            this.prisma.outboxEvent.create({
              data: {
                id: uuidv4(),
                eventType: EventTypes.PAYMENT_SUCCESS,
                aggregateId: payment.orderId,
                payload: {
                  orderId: payment.orderId,
                  paymentId: payment.id,
                  amount: payment.amount,
                  provider: payment.provider,
                  providerPaymentId:
                    providerStatus.providerPaymentId || payment.providerOrderId,
                },
              },
            }),
          ]);

          this.logger.log(
            `Reconciliation: Payment ${payment.id} marked as CAPTURED`,
          );
        } else if (providerStatus.status === 'failed') {
          await this.prisma.payment.update({
            where: { id: payment.id },
            data: { status: 'FAILED' },
          });

          this.logger.log(
            `Reconciliation: Payment ${payment.id} marked as FAILED`,
          );
        } else if (providerStatus.status === 'expired') {
          await this.prisma.payment.update({
            where: { id: payment.id },
            data: { status: 'EXPIRED' },
          });

          this.logger.log(
            `Reconciliation: Payment ${payment.id} marked as EXPIRED`,
          );
        } else {
          this.logger.log(
            `Reconciliation: Payment ${payment.id} still pending at provider`,
          );
        }
      } catch (error) {
        this.logger.error(
          `Reconciliation error for payment ${payment.id}`,
          error,
        );
      }
    }

    this.logger.log('Payment reconciliation completed');
  }
}

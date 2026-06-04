import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from 'prisma/prisma.service';
import { PaymentProviderFactory } from '../providers/payment-provider.factory';
import { v4 as uuidv4 } from 'uuid';

@Injectable()
export class WebhookService {
  private readonly logger = new Logger(WebhookService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly providerFactory: PaymentProviderFactory,
  ) {}

  async handleRazorpayWebhook(body: any, rawBody: Buffer, signature: string) {
    this.logger.log('Processing Razorpay webhook', JSON.stringify(body));

    const webhookSecret = this.configService.get<string>(
      'RAZORPAY_WEBHOOK_SECRET',
      '',
    );

    // Use the raw body string for signature verification
    // Razorpay signs the exact raw bytes, not JSON.stringify(parsed body)
    const provider = this.providerFactory.getProvider('RAZORPAY');
    const isValid = provider.verifyWebhookSignature({
      body: rawBody.toString('utf8'),
      signature,
      secret: webhookSecret,
    });

    console.log('WEBHOOK VALID => ', isValid);

    // Log webhook regardless of validity
    const webhookLog = await this.prisma.webhookLog.create({
      data: {
        provider: 'RAZORPAY',
        eventType: body?.event || 'unknown',
        providerEventId: body?.payload?.payment?.entity?.id || null,
        payload: body,
        signature,
        isValid,
      },
    });

    console.log('WEBHOOK LOG => ', webhookLog);

    if (!isValid) {
      this.logger.warn('Invalid Razorpay webhook signature');
      throw new BadRequestException('Invalid webhook signature');
    }

    const eventType = body?.event;
    const paymentEntity = body?.payload?.payment?.entity;

    if (!paymentEntity) {
      this.logger.warn('No payment entity in Razorpay webhook payload');
      return { status: 'ignored', webhookLogId: webhookLog.id };
    }

    const providerEventId = paymentEntity.id;

    // Idempotency check
    const existingEvent = await this.prisma.providerEvent.findUnique({
      where: { providerEventId },
    });

    console.log('Existing Event => ', JSON.stringify(existingEvent));

    if (existingEvent) {
      this.logger.warn(
        `Razorpay event already processed: ${providerEventId}`,
      );
      return { status: 'duplicate', webhookLogId: webhookLog.id };
    }

    const razorpayOrderId = paymentEntity.order_id;

    console.log('Razorpay Order ID => ', razorpayOrderId);

    // Find payment by providerOrderId
    const payment = await this.prisma.payment.findFirst({
      where: { providerOrderId: razorpayOrderId },
    });

    console.log('Payment => ', JSON.stringify(payment));

    if (!payment) {
      this.logger.warn(
        `Payment not found for Razorpay order: ${razorpayOrderId}`,
      );
      return { status: 'payment_not_found', webhookLogId: webhookLog.id };
    }

    if (eventType === 'payment.authorized' || eventType === 'payment.captured') {
      console.log('Payment Authorized or Captured');
      // Verify amount matches
      if (paymentEntity.amount !== payment.amount) {
        this.logger.error(
          `Amount mismatch: expected ${payment.amount}, got ${paymentEntity.amount}`,
        );
        throw new BadRequestException('Payment amount mismatch');
      }

      // Transactional update: Payment + OutboxEvent + ProviderEvent
      await this.prisma.$transaction([
        this.prisma.payment.update({
          where: { id: payment.id },
          data: {
            status: 'CAPTURED',
            providerPaymentId: providerEventId,
          },
        }),
        this.prisma.outboxEvent.create({
          data: {
            id: uuidv4(),
            eventType: 'PAYMENT_SUCCESS',
            aggregateId: payment.orderId,
            payload: {
              orderId: payment.orderId,
              paymentId: payment.id,
              amount: payment.amount,
              provider: 'RAZORPAY',
              providerPaymentId: providerEventId,
            },
          },
        }),
        this.prisma.providerEvent.create({
          data: {
            provider: 'RAZORPAY',
            eventType,
            providerEventId,
            payload: paymentEntity,
            status: 'PROCESSED',
          },
        }),
        this.prisma.webhookLog.update({
          where: { id: webhookLog.id },
          data: { processedAt: new Date() },
        }),
      ]);

      this.logger.log(
        `Razorpay payment captured for order: ${payment.orderId}`,
      );
      return { status: 'captured', paymentId: payment.id };
    }

    if (eventType === 'payment.failed') {
      console.log('Payment Failed');
      await this.prisma.$transaction([
        this.prisma.payment.update({
          where: { id: payment.id },
          data: {
            status: 'FAILED',
            providerPaymentId: providerEventId,
          },
        }),
        this.prisma.outboxEvent.create({
          data: {
            id: uuidv4(),
            eventType: 'PAYMENT_FAILED',
            aggregateId: payment.orderId,
            payload: {
              orderId: payment.orderId,
              paymentId: payment.id,
              reason: paymentEntity.error_description || 'Payment failed',
            },
          },
        }),
        this.prisma.providerEvent.create({
          data: {
            provider: 'RAZORPAY',
            eventType,
            providerEventId,
            payload: paymentEntity,
            status: 'PROCESSED',
          },
        }),
        this.prisma.webhookLog.update({
          where: { id: webhookLog.id },
          data: { processedAt: new Date() },
        }),
      ]);

      this.logger.log(`Razorpay payment failed for order: ${payment.orderId}`);
      return { status: 'failed', paymentId: payment.id };
    }

    this.logger.log(`Unhandled Razorpay event type: ${eventType}`);
    return { status: 'ignored', eventType };
  }

  async handleStripeWebhook(rawBody: Buffer, signature: string) {
    this.logger.log('Processing Stripe webhook');

    const webhookSecret = this.configService.get<string>(
      'STRIPE_WEBHOOK_SECRET',
      '',
    );

    const provider = this.providerFactory.getProvider('STRIPE');
    const isValid = provider.verifyWebhookSignature({
      body: rawBody,
      signature,
      secret: webhookSecret,
    });

    let parsedBody: any;
    try {
      parsedBody = JSON.parse(rawBody.toString());
    } catch {
      parsedBody = {};
    }

    const webhookLog = await this.prisma.webhookLog.create({
      data: {
        provider: 'STRIPE',
        eventType: parsedBody?.type || 'unknown',
        providerEventId: parsedBody?.id || null,
        payload: parsedBody,
        signature,
        isValid,
      },
    });

    if (!isValid) {
      this.logger.warn('Invalid Stripe webhook signature');
      throw new BadRequestException('Invalid webhook signature');
    }

    const eventType = parsedBody?.type;
    const paymentIntent = parsedBody?.data?.object;

    if (!paymentIntent) {
      this.logger.warn('No data object in Stripe webhook payload');
      return { status: 'ignored', webhookLogId: webhookLog.id };
    }

    const providerEventId = parsedBody.id;

    // Idempotency check
    const existingEvent = await this.prisma.providerEvent.findUnique({
      where: { providerEventId },
    });

    if (existingEvent) {
      this.logger.warn(`Stripe event already processed: ${providerEventId}`);
      return { status: 'duplicate', webhookLogId: webhookLog.id };
    }

    const paymentIntentId = paymentIntent.id;

    // Find payment by providerOrderId
    const payment = await this.prisma.payment.findFirst({
      where: { providerOrderId: paymentIntentId },
    });

    if (!payment) {
      this.logger.warn(
        `Payment not found for Stripe PaymentIntent: ${paymentIntentId}`,
      );
      return { status: 'payment_not_found', webhookLogId: webhookLog.id };
    }

    if (eventType === 'payment_intent.succeeded') {
      // Verify amount
      if (paymentIntent.amount !== payment.amount) {
        this.logger.error(
          `Amount mismatch: expected ${payment.amount}, got ${paymentIntent.amount}`,
        );
        throw new BadRequestException('Payment amount mismatch');
      }

      await this.prisma.$transaction([
        this.prisma.payment.update({
          where: { id: payment.id },
          data: {
            status: 'CAPTURED',
            providerPaymentId: paymentIntentId,
          },
        }),
        this.prisma.outboxEvent.create({
          data: {
            id: uuidv4(),
            eventType: 'PAYMENT_SUCCESS',
            aggregateId: payment.orderId,
            payload: {
              orderId: payment.orderId,
              paymentId: payment.id,
              amount: payment.amount,
              provider: 'STRIPE',
              providerPaymentId: paymentIntentId,
            },
          },
        }),
        this.prisma.providerEvent.create({
          data: {
            provider: 'STRIPE',
            eventType,
            providerEventId,
            payload: paymentIntent,
            status: 'PROCESSED',
          },
        }),
        this.prisma.webhookLog.update({
          where: { id: webhookLog.id },
          data: { processedAt: new Date() },
        }),
      ]);

      this.logger.log(
        `Stripe payment succeeded for order: ${payment.orderId}`,
      );
      return { status: 'captured', paymentId: payment.id };
    }

    if (eventType === 'payment_intent.payment_failed') {
      await this.prisma.$transaction([
        this.prisma.payment.update({
          where: { id: payment.id },
          data: {
            status: 'FAILED',
            providerPaymentId: paymentIntentId,
          },
        }),
        this.prisma.outboxEvent.create({
          data: {
            id: uuidv4(),
            eventType: 'PAYMENT_FAILED',
            aggregateId: payment.orderId,
            payload: {
              orderId: payment.orderId,
              paymentId: payment.id,
              reason:
                paymentIntent.last_payment_error?.message || 'Payment failed',
            },
          },
        }),
        this.prisma.providerEvent.create({
          data: {
            provider: 'STRIPE',
            eventType,
            providerEventId,
            payload: paymentIntent,
            status: 'PROCESSED',
          },
        }),
        this.prisma.webhookLog.update({
          where: { id: webhookLog.id },
          data: { processedAt: new Date() },
        }),
      ]);

      this.logger.log(`Stripe payment failed for order: ${payment.orderId}`);
      return { status: 'failed', paymentId: payment.id };
    }

    this.logger.log(`Unhandled Stripe event type: ${eventType}`);
    return { status: 'ignored', eventType };
  }
}

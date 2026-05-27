import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Stripe from 'stripe';
import {
  PaymentProviderStrategy,
  CreateProviderOrderParams,
  ProviderOrderResult,
  WebhookSignatureParams,
  ProviderPaymentStatus,
  CreateRefundParams,
  ProviderRefundResult,
} from '../interfaces/payment-provider.interface';

@Injectable()
export class StripeStrategy implements PaymentProviderStrategy {
  private readonly logger = new Logger(StripeStrategy.name);
  private readonly stripe: Stripe;

  constructor(private readonly configService: ConfigService) {
    this.stripe = new Stripe(
      this.configService.get<string>('STRIPE_SECRET_KEY', ''),
    );
  }

  async createOrder(params: CreateProviderOrderParams): Promise<ProviderOrderResult> {
    this.logger.log(`Creating Stripe PaymentIntent for orderId: ${params.orderId}, amount: ${params.amount}`);

    const paymentIntent = await this.stripe.paymentIntents.create({
      amount: params.amount,
      currency: params.currency.toLowerCase(),
      metadata: {
        orderId: params.orderId,
        ...params.metadata,
      },
      automatic_payment_methods: { enabled: true },
    });

    this.logger.log(`Stripe PaymentIntent created: ${paymentIntent.id}`);

    return {
      providerOrderId: paymentIntent.id,
      providerData: {
        clientSecret: paymentIntent.client_secret,
        paymentIntentId: paymentIntent.id,
        publishableKey: this.configService.get<string>('STRIPE_PUBLISHABLE_KEY'),
      },
    };
  }

  verifyWebhookSignature(params: WebhookSignatureParams): boolean {
    try {
      this.stripe.webhooks.constructEvent(
        params.body,
        params.signature,
        params.secret,
      );
      return true;
    } catch (error) {
      this.logger.error('Stripe webhook signature verification failed', error);
      return false;
    }
  }

  async fetchPaymentStatus(providerOrderId: string): Promise<ProviderPaymentStatus> {
    this.logger.log(`Fetching Stripe payment status for PaymentIntent: ${providerOrderId}`);

    const paymentIntent = await this.stripe.paymentIntents.retrieve(providerOrderId);

    switch (paymentIntent.status) {
      case 'succeeded':
        return {
          status: 'paid',
          providerPaymentId: paymentIntent.id,
          amount: paymentIntent.amount,
        };
      case 'canceled':
        return { status: 'expired' };
      case 'requires_payment_method':
        return { status: 'failed' };
      default:
        return { status: 'pending' };
    }
  }

  async createRefund(params: CreateRefundParams): Promise<ProviderRefundResult> {
    this.logger.log(
      `Creating Stripe refund for payment: ${params.providerPaymentId}, amount: ${params.amount}`,
    );

    const refund = await this.stripe.refunds.create({
      payment_intent: params.providerPaymentId,
      amount: params.amount,
      reason: 'requested_by_customer',
    });

    this.logger.log(`Stripe refund created: ${refund.id}`);

    return {
      providerRefundId: refund.id,
      status: refund.status || 'succeeded',
    };
  }
}

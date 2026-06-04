import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import Razorpay from 'razorpay';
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
export class RazorpayStrategy implements PaymentProviderStrategy {
  private readonly logger = new Logger(RazorpayStrategy.name);
  private readonly razorpay: Razorpay;

  constructor(private readonly configService: ConfigService) {
    this.razorpay = new Razorpay({
      key_id: this.configService.get<string>('RAZORPAY_KEY_ID', ''),
      key_secret: this.configService.get<string>('RAZORPAY_KEY_SECRET', ''),
    });
  }

  async createOrder(params: CreateProviderOrderParams): Promise<ProviderOrderResult> {
    this.logger.log(`Creating Razorpay order for orderId: ${params.orderId}, amount: ${params.amount}`);

    const order = await this.razorpay.orders.create({
      amount: params.amount,
      currency: params.currency,
      receipt: params.orderId,
      notes: params.metadata || {},
    });

    this.logger.log(`Razorpay order created: ${order.id}`);

    return {
      providerOrderId: order.id,
      providerData: {
        orderId: order.id,
        amount: order.amount,
        currency: order.currency,
        keyId: this.configService.get<string>('RAZORPAY_KEY_ID'),
      },
    };
  }

  verifyWebhookSignature(params: WebhookSignatureParams): boolean {
    try {
      // params.body is the raw body string from the HTTP request
      const bodyString =
        typeof params.body === 'string'
          ? params.body
          : JSON.stringify(params.body);

      const expectedSignature = crypto
        .createHmac('sha256', params.secret)
        .update(bodyString)
        .digest('hex');

      return expectedSignature === params.signature;
    } catch (error) {
      this.logger.error('Razorpay webhook signature verification failed', error);
      return false;
    }
  }

  async fetchPaymentStatus(providerOrderId: string): Promise<ProviderPaymentStatus> {
    this.logger.log(`Fetching Razorpay payment status for order: ${providerOrderId}`);

    const order = await this.razorpay.orders.fetch(providerOrderId);
    const payments = await this.razorpay.orders.fetchPayments(providerOrderId);

    const capturedPayment = (payments as any).items?.find(
      (p: any) => p.status === 'captured',
    );

    if (capturedPayment) {
      return {
        status: 'paid',
        providerPaymentId: capturedPayment.id,
        amount: Number(capturedPayment.amount),
      };
    }

    const failedPayment = (payments as any).items?.find(
      (p: any) => p.status === 'failed',
    );

    if (failedPayment) {
      return { status: 'failed' };
    }

    if (order.status === 'paid') {
      return {
        status: 'paid',
        amount: Number(order.amount),
      };
    }

    if ((order.status as string) === 'expired') {
      return { status: 'expired' };
    }

    return { status: 'pending' };
  }

  async createRefund(params: CreateRefundParams): Promise<ProviderRefundResult> {
    this.logger.log(
      `Creating Razorpay refund for payment: ${params.providerPaymentId}, amount: ${params.amount}`,
    );

    const refund = await this.razorpay.payments.refund(params.providerPaymentId, {
      amount: params.amount,
      notes: params.reason ? { reason: params.reason } : {},
    });

    this.logger.log(`Razorpay refund created: ${refund.id}`);

    return {
      providerRefundId: refund.id,
      status: refund.status || 'processed',
    };
  }
}

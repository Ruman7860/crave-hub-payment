import {
  Injectable,
  Logger,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from 'prisma/prisma.service';
import { PaymentProviderFactory } from '../providers/payment-provider.factory';
import { CreatePaymentDto } from './dto/create-payment.dto';

@Injectable()
export class PaymentService {
  private readonly logger = new Logger(PaymentService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly providerFactory: PaymentProviderFactory,
  ) { }

  async createPayment(dto: CreatePaymentDto) {
    this.logger.log(`Creating payment for orderId: ${dto.orderId}`);

    // Idempotency check: if payment already exists for this orderId, return it
    const existingPayment = await this.prisma.payment.findUnique({
      where: { orderId: dto.orderId },
    });

    if (existingPayment) {
      this.logger.warn(`Payment already exists for orderId: ${dto.orderId}`);
      throw new ConflictException(
        `Payment already exists for order ${dto.orderId}`,
      );
    }

    const currency = dto.currency || 'INR';
    const provider = this.providerFactory.getProvider(dto.provider);

    // Create order with the payment provider
    const providerResult = await provider.createOrder({
      amount: dto.amount,
      currency,
      orderId: dto.orderId,
    });

    // Create payment record
    const payment = await this.prisma.payment.create({
      data: {
        orderId: dto.orderId,
        userId: dto.userId,
        amount: dto.amount,
        currency,
        provider: dto.provider as any,
        providerOrderId: providerResult.providerOrderId,
        status: 'PENDING',
      },
    });

    this.logger.log(
      `Payment created: ${payment.id}, providerOrderId: ${providerResult.providerOrderId}`,
    );

    return {
      paymentId: payment.id,
      orderId: payment.orderId,
      provider: payment.provider,
      status: payment.status,
      providerData: providerResult.providerData,
    };
  }

  async getPaymentByOrderId(orderId: string) {
    this.logger.log(`Fetching payment for orderId: ${orderId}`);

    const payment = await this.prisma.payment.findUnique({
      where: { orderId },
    });

    if (!payment) {
      throw new NotFoundException(
        `Payment not found for order ${orderId}`,
      );
    }

    return {
      paymentId: payment.id,
      orderId: payment.orderId,
      userId: payment.userId,
      amount: payment.amount,
      currency: payment.currency,
      provider: payment.provider,
      providerOrderId: payment.providerOrderId,
      providerPaymentId: payment.providerPaymentId,
      status: payment.status,
      createdAt: payment.createdAt,
      updatedAt: payment.updatedAt,
    };
  }

  async getPaymentDetails(orderId: string) {
    this.logger.log(`Fetching payment details for orderId: ${orderId}`);

    const payment = await this.prisma.payment.findUnique({
      where: { orderId },
      include: { refunds: true },
    });

    if (!payment) {
      throw new NotFoundException(
        `Payment not found for order ${orderId}`,
      );
    }

    return {
      paymentId: payment.id,
      orderId: payment.orderId,
      userId: payment.userId,
      amount: payment.amount,
      currency: payment.currency,
      provider: payment.provider,
      providerOrderId: payment.providerOrderId,
      providerPaymentId: payment.providerPaymentId,
      status: payment.status,
      metadata: payment.metadata,
      refunds: payment.refunds.map((r) => ({
        refundId: r.id,
        amount: r.amount,
        reason: r.reason,
        status: r.status,
        providerRefundId: r.providerRefundId,
        processedAt: r.processedAt,
        createdAt: r.createdAt,
      })),
      createdAt: payment.createdAt,
      updatedAt: payment.updatedAt,
    };
  }
}

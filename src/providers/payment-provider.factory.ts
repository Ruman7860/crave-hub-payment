import { Injectable, BadRequestException } from '@nestjs/common';
import { RazorpayStrategy } from './razorpay/razorpay.strategy';
import { StripeStrategy } from './stripe/stripe.strategy';
import { PaymentProviderStrategy } from './interfaces/payment-provider.interface';

@Injectable()
export class PaymentProviderFactory {
  constructor(
    private readonly razorpayStrategy: RazorpayStrategy,
    private readonly stripeStrategy: StripeStrategy,
  ) {}

  getProvider(provider: string): PaymentProviderStrategy {
    switch (provider) {
      case 'RAZORPAY':
        return this.razorpayStrategy;
      case 'STRIPE':
        return this.stripeStrategy;
      default:
        throw new BadRequestException(
          `Unsupported payment provider: ${provider}`,
        );
    }
  }
}

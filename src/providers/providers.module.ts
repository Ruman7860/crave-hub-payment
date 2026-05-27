import { Module } from '@nestjs/common';
import { RazorpayStrategy } from './razorpay/razorpay.strategy';
import { StripeStrategy } from './stripe/stripe.strategy';
import { PaymentProviderFactory } from './payment-provider.factory';

@Module({
  providers: [RazorpayStrategy, StripeStrategy, PaymentProviderFactory],
  exports: [PaymentProviderFactory, RazorpayStrategy, StripeStrategy],
})
export class ProvidersModule {}

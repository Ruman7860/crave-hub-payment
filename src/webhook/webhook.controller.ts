import { Controller, Post, Req, Headers, RawBody } from '@nestjs/common';
import { Request } from 'express';
import { WebhookService } from './webhook.service';

@Controller('webhooks')
export class WebhookController {
  constructor(private readonly webhookService: WebhookService) {}

  @Post('razorpay')
  async handleRazorpayWebhook(
    @Req() req: Request,
    @RawBody() rawBody: Buffer,
    @Headers('x-razorpay-signature') signature: string,
  ) {
    console.log('WEBHOOK HIT => ', JSON.stringify(req.body));
    return this.webhookService.handleRazorpayWebhook(
      req.body,
      rawBody,
      signature,
    );
  }

  @Post('stripe')
  async handleStripeWebhook(
    @RawBody() rawBody: Buffer,
    @Headers('stripe-signature') signature: string,
  ) {
    return this.webhookService.handleStripeWebhook(rawBody, signature);
  }
}

export interface CreateProviderOrderParams {
  amount: number;
  currency: string;
  orderId: string;
  metadata?: Record<string, string>;
}

export interface ProviderOrderResult {
  providerOrderId: string;
  providerData: Record<string, any>;
}

export interface WebhookSignatureParams {
  body: any;
  signature: string;
  secret: string;
}

export interface ProviderPaymentStatus {
  status: 'paid' | 'failed' | 'pending' | 'expired';
  providerPaymentId?: string;
  amount?: number;
}

export interface CreateRefundParams {
  providerPaymentId: string;
  amount: number;
  reason?: string;
}

export interface ProviderRefundResult {
  providerRefundId: string;
  status: string;
}

export interface PaymentProviderStrategy {
  createOrder(params: CreateProviderOrderParams): Promise<ProviderOrderResult>;
  verifyWebhookSignature(params: WebhookSignatureParams): boolean;
  fetchPaymentStatus(
    providerOrderId: string,
  ): Promise<ProviderPaymentStatus>;
  createRefund(params: CreateRefundParams): Promise<ProviderRefundResult>;
}

export type PaymentAction = 'approve' | 'decline' | 'cancel';

export interface CreatePaymentInput {
  /** Valor em reais (ex.: 19.9) — convertido pelo chamador via toGatewayAmount. */
  amountReais: number;
  /** Nossa referência do pagamento (order.id). */
  reference: string;
  method: 'pix';
  description?: string;
  metadata?: Record<string, unknown>;
}

export interface PaymentResult {
  id: string;
  status: string;
  pixCode?: string;
  /** Resposta crua do gateway (persistida em payment_attempts.raw_response). */
  raw: unknown;
}

export interface ActionResult {
  id: string;
  status: string;
  raw: unknown;
}

export interface GatewayClient {
  createPayment(input: CreatePaymentInput): Promise<PaymentResult>;
  performAction(
    paymentId: string,
    action: PaymentAction,
  ): Promise<ActionResult>;
  getPayment(paymentId: string): Promise<PaymentResult>;
}

/**
 * Erro do gateway. `code` carrega o campo `error` do corpo da resposta
 * (`invalid_token`, `sandbox_unavailable`, `endpoint_not_found`,
 * `request_error`), `http_<status>` quando a resposta não traz `error`, ou
 * `timeout`/`network_error` para falhas de transporte.
 */
export class GatewayError extends Error {
  readonly code: string;
  readonly httpStatus?: number;

  constructor(code: string, message: string, httpStatus?: number) {
    super(message);
    this.name = 'GatewayError';
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

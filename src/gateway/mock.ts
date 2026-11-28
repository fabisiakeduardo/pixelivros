import { randomBytes } from 'node:crypto';

import {
  GatewayError,
  type GatewayClient,
  type PaymentAction,
} from './types.js';

const ACTION_STATUS: Record<PaymentAction, string> = {
  approve: 'approved',
  decline: 'declined',
  cancel: 'cancelled',
};

interface MockPayment {
  id: string;
  status: string;
  amount?: number;
  currency?: string;
  method?: string;
  reference?: string;
  description?: string;
  metadata?: Record<string, unknown>;
  pix_code?: string;
  created_at: string;
}

/**
 * Gateway simulado localmente (GATEWAY_MODE=mock). Mantém o mesmo contrato e
 * formato de resposta da API JF real — ids `payments_<hex16>`, `pix_code`
 * `SIMULATED_PIX_NOT_PAYABLE_<id>`, `environment: 'staging'`,
 * `simulated: true` — mas guarda estado em memória para o fluxo de dev.
 * Como na API real, ids não precisam existir: ações e GET sobre um id
 * desconhecido respondem normalmente.
 */
export function createMockGateway(): GatewayClient {
  const payments = new Map<string, MockPayment>();

  function toRaw(payment: MockPayment): Record<string, unknown> {
    return {
      ...payment,
      type: 'payments',
      environment: 'staging',
      simulated: true,
    };
  }

  return {
    async createPayment(input) {
      if (!Number.isFinite(input.amountReais) || input.amountReais <= 0) {
        throw new GatewayError(
          'request_error',
          'amount deve ser um número positivo',
          400,
        );
      }
      const id = `payments_${randomBytes(8).toString('hex')}`;
      const payment: MockPayment = {
        id,
        status: 'pending',
        amount: input.amountReais,
        currency: 'BRL',
        method: input.method,
        reference: input.reference,
        pix_code: `SIMULATED_PIX_NOT_PAYABLE_${id}`,
        created_at: new Date().toISOString(),
        ...(input.description !== undefined
          ? { description: input.description }
          : {}),
        ...(input.metadata !== undefined ? { metadata: input.metadata } : {}),
      };
      payments.set(id, payment);
      return {
        id,
        status: payment.status,
        pixCode: payment.pix_code,
        raw: toRaw(payment),
      };
    },

    async performAction(paymentId, action) {
      const payment = payments.get(paymentId) ?? {
        id: paymentId,
        status: 'pending',
        created_at: new Date().toISOString(),
      };
      payment.status = ACTION_STATUS[action];
      payments.set(paymentId, payment);
      return { id: paymentId, status: payment.status, raw: toRaw(payment) };
    },

    async getPayment(paymentId) {
      const payment = payments.get(paymentId) ?? {
        id: paymentId,
        status: 'pending',
        created_at: new Date().toISOString(),
      };
      return {
        id: payment.id,
        status: payment.status,
        pixCode: payment.pix_code,
        raw: toRaw(payment),
      };
    },
  };
}

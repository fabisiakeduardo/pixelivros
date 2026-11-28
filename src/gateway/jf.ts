import { httpRequest } from '../lib/http.js';
import {
  GatewayError,
  type CreatePaymentInput,
  type GatewayClient,
  type PaymentResult,
} from './types.js';

const REQUEST_TIMEOUT_MS = 10_000;

export interface JfGatewayOptions {
  baseUrl: string;
  token: string;
}

/** Formato do recurso `payments` na API JF (campos relevantes; o resto vai em `raw`). */
interface JfPayment {
  id?: string;
  status?: string;
  pix_code?: string;
  error?: string;
}

/**
 * Cliente real do gateway Juntos Se Faz (staging). A API é simulada e sem
 * persistência: GET não reflete estado e ids não precisam existir — usamos a
 * resposta da ação como confirmação.
 */
export function createJfGateway(options: JfGatewayOptions): GatewayClient {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const headers = {
    Authorization: `Bearer ${options.token}`,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };

  async function request(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
  ): Promise<JfPayment> {
    let response;
    try {
      response = await httpRequest(`${baseUrl}${path}`, {
        method,
        headers,
        body,
        timeoutMs: REQUEST_TIMEOUT_MS,
      });
    } catch (err) {
      throw toTransportError(err);
    }
    if (response.status < 200 || response.status >= 300) {
      throw toHttpError(response.status, response.body);
    }
    return (response.body ?? {}) as JfPayment;
  }

  return {
    async createPayment(input: CreatePaymentInput): Promise<PaymentResult> {
      // A criação é sempre pending — não aceitamos `status` na entrada.
      const payload = await request('POST', '/payments', {
        amount: input.amountReais,
        currency: 'BRL',
        method: input.method,
        reference: input.reference,
        status: 'pending',
        ...(input.description !== undefined
          ? { description: input.description }
          : {}),
        ...(input.metadata !== undefined ? { metadata: input.metadata } : {}),
      });
      return toPaymentResult(payload);
    },

    async performAction(paymentId, action) {
      const payload = await request(
        'POST',
        `/payments/${encodeURIComponent(paymentId)}/${action}`,
      );
      return {
        id: payload.id ?? paymentId,
        status: payload.status ?? 'unknown',
        raw: payload,
      };
    },

    async getPayment(paymentId: string): Promise<PaymentResult> {
      const payload = await request(
        'GET',
        `/payments/${encodeURIComponent(paymentId)}`,
      );
      return toPaymentResult(payload);
    },
  };
}

function toPaymentResult(payload: JfPayment): PaymentResult {
  return {
    id: payload.id ?? '',
    status: payload.status ?? 'unknown',
    pixCode: payload.pix_code,
    raw: payload,
  };
}

function toHttpError(status: number, body: unknown): GatewayError {
  const code =
    typeof body === 'object' &&
    body !== null &&
    typeof (body as { error?: unknown }).error === 'string'
      ? (body as { error: string }).error
      : `http_${status}`;
  return new GatewayError(
    code,
    `Gateway respondeu HTTP ${status} (${code})`,
    status,
  );
}

function toTransportError(err: unknown): GatewayError {
  if (
    err instanceof Error &&
    (err.name === 'AbortError' || err.name === 'TimeoutError')
  ) {
    return new GatewayError(
      'timeout',
      `Timeout ao chamar o gateway (${REQUEST_TIMEOUT_MS}ms)`,
    );
  }
  const message = err instanceof Error ? err.message : String(err);
  return new GatewayError(
    'network_error',
    `Falha de rede ao chamar o gateway: ${message}`,
  );
}

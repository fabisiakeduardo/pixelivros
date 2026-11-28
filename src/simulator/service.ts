import { randomUUID } from 'node:crypto';

import { config } from '../config.js';
import { gateway, type PaymentAction } from '../gateway/index.js';
import {
  getOrderForView,
  PedidoNaoEncontradoError,
} from '../orders/service.js';
import { signPayload } from '../webhooks/signature.js';

const WEBHOOK_TIMEOUT_MS = 10_000;

/**
 * A tentativa atual não está `pending` — o simulador só move cobranças
 * abertas. A rota mapeia para 409.
 */
export class SimulacaoIndisponivelError extends Error {
  constructor(orderId: string, status: string) {
    super(
      `pedido ${orderId}: simulação exige tentativa pending (atual: ${status})`,
    );
    this.name = 'SimulacaoIndisponivelError';
  }
}

/** O endpoint de webhook rejeitou o evento simulado ou não respondeu 2xx. */
export class WebhookSimulacaoError extends Error {
  constructor(status: number, body: string) {
    super(`webhook respondeu ${status}: ${body}`);
    this.name = 'WebhookSimulacaoError';
  }
}

/**
 * Simula o desfecho de uma cobrança pendente pelo caminho REAL de
 * produção — o gateway JF de staging não emite webhooks, então nós
 * mesmos disparamos a notificação:
 *
 * 1. `gateway.performAction` executa a ação de verdade no gateway
 *    (approve/decline/cancel no pagamento da tentativa atual);
 * 2. montamos o evento no formato que o gateway emitiria;
 * 3. o corpo é assinado com `signPayload` e POSTado via HTTP real no
 *    próprio `/webhooks/jf`, passando por verificação HMAC, dedupe e
 *    `applyGatewayEvent` — nada de bypass nem escrita direta no banco.
 *
 * `webhookUrl` é injetada pelo chamador: a rota usa
 * `${config.publicBaseUrl}/webhooks/jf`; testes apontam para o servidor
 * ephemeral. Retorna void — a transição de estado é feita pelo webhook.
 */
export async function simulateOutcome(
  orderId: string,
  outcome: PaymentAction,
  webhookUrl: string,
): Promise<void> {
  const view = await getOrderForView(orderId);
  if (!view) {
    throw new PedidoNaoEncontradoError(orderId);
  }

  const attempt = view.latestAttempt;
  if (
    !attempt ||
    attempt.status !== 'pending' ||
    attempt.gateway_payment_id === null
  ) {
    throw new SimulacaoIndisponivelError(
      orderId,
      attempt?.status ?? 'inexistente',
    );
  }

  const result = await gateway.performAction(
    attempt.gateway_payment_id,
    outcome,
  );

  const rawBody = JSON.stringify({
    event_id: randomUUID(),
    payment_id: result.id,
    status: result.status,
    occurred_at: new Date().toISOString(),
  });

  const res = await fetch(webhookUrl, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-webhook-signature': signPayload(rawBody, config.webhookSecret),
    },
    body: rawBody,
    signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new WebhookSimulacaoError(res.status, await res.text());
  }
}

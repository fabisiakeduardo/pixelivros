import { withTx } from '../db/pool.js';
import {
  mapAttemptStatus,
  mapOrderStatus,
} from '../orders/statusMap.js';

// Vocabulário de status que o gateway JF emite. Um evento com status
// fora desta lista é rejeitado (400): registraríamos um evento que não
// sabemos interpretar e o mapeamento silencioso para `pending` poderia
// mascarar um problema real de integração.
const STATUS_JF = new Set([
  'pending',
  'approved',
  'declined',
  'failed',
  'cancelled',
]);

export interface GatewayEvent {
  eventId: string;
  paymentId: string;
  status: string;
  /** Payload JSON completo do evento, persistido em webhook_events. */
  raw: unknown;
}

export type ApplyResult = 'applied' | 'duplicate' | 'orphan' | 'stale';

export class EventoInvalidoError extends Error {
  constructor(status: string) {
    super(`status de evento desconhecido: ${status}`);
    this.name = 'EventoInvalidoError';
  }
}

interface TentativaRow {
  id: string;
  order_id: string;
}

/**
 * Aplica um evento já autenticado do gateway, de forma idempotente:
 *
 * - `duplicate` — mesmo `payment_id:status` já processado (dedupe_key
 *   UNIQUE em webhook_events);
 * - `orphan` — `gateway_payment_id` desconhecido; o evento é gravado
 *   mesmo assim para auditoria;
 * - `stale` — a tentativa já está em estado terminal (approved/
 *   cancelled); evento atrasado/fora de ordem vira no-op;
 * - `applied` — tentativa e pedido atualizados.
 *
 * Tudo dentro de uma única transação: se algo falhar no meio, o evento
 * não fica marcado como processado e a entrega pode ser repetida.
 */
export async function applyGatewayEvent(
  evt: GatewayEvent,
): Promise<ApplyResult> {
  if (!STATUS_JF.has(evt.status)) {
    throw new EventoInvalidoError(evt.status);
  }

  return withTx(async (client) => {
    const dedupeKey = `${evt.paymentId}:${evt.status}`;
    const inserido = await client.query(
      `INSERT INTO webhook_events (dedupe_key, payload, signature_ok)
       VALUES ($1, $2, true)
       ON CONFLICT (dedupe_key) DO NOTHING
       RETURNING id`,
      [dedupeKey, JSON.stringify(evt.raw ?? null)],
    );
    if (inserido.rows.length === 0) {
      return 'duplicate';
    }

    const { rows } = await client.query<TentativaRow>(
      'SELECT id, order_id FROM payment_attempts WHERE gateway_payment_id = $1',
      [evt.paymentId],
    );
    const tentativa = rows[0];
    if (!tentativa) {
      return 'orphan';
    }

    // Guarda de terminal: evento atrasado nunca rebaixa uma tentativa ou
    // pedido já aprovado/cancelado (o UPDATE não encontra linha → stale).
    const atualizada = await client.query(
      `UPDATE payment_attempts
          SET status = $2, updated_at = now()
        WHERE id = $1
          AND status NOT IN ('approved', 'cancelled')`,
      [tentativa.id, mapAttemptStatus(evt.status)],
    );
    if (atualizada.rowCount === 0) {
      return 'stale';
    }

    await client.query(
      `UPDATE orders
          SET status = $2, updated_at = now()
        WHERE id = $1
          AND status NOT IN ('approved', 'cancelled')`,
      [tentativa.order_id, mapOrderStatus(evt.status)],
    );
    return 'applied';
  });
}

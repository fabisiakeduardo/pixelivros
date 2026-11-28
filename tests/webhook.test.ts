import './setup.js';

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';

import { createApp } from '../src/app.js';
import { config } from '../src/config.js';
import { runMigrations } from '../src/db/migrate.js';
import { closePool, query } from '../src/db/pool.js';
import {
  applyGatewayEvent,
  EventoInvalidoError,
} from '../src/webhooks/handler.js';
import {
  parseSignatureHeader,
  signPayload,
  verifySignature,
} from '../src/webhooks/signature.js';

let server: Server;
let baseUrl: string;

before(async () => {
  await runMigrations();
  server = createApp().listen(0);
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${port}`;
});

after(async () => {
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  await closePool();
});

function corpoEvento(
  paymentId: string,
  status: string,
  extras: Record<string, unknown> = {},
): string {
  return JSON.stringify({
    event_id: randomUUID(),
    payment_id: paymentId,
    status,
    occurred_at: new Date().toISOString(),
    ...extras,
  });
}

function cabecalhoAssinatura(rawBody: string, t?: number): string {
  return signPayload(rawBody, config.webhookSecret, t);
}

async function postWebhook(
  rawBody: string,
  signatureHeader?: string,
): Promise<Response> {
  return fetch(`${baseUrl}/webhooks/jf`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(signatureHeader !== undefined
        ? { 'x-webhook-signature': signatureHeader }
        : {}),
    },
    body: rawBody,
  });
}

// Cria um pedido real via formulário e devolve ids do pedido e do
// pagamento no gateway; o caminho mais próximo do fluxo de produção.
async function criaPedido(): Promise<{
  orderId: string;
  paymentId: string;
}> {
  const res = await fetch(`${baseUrl}/checkout`, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      origin: baseUrl,
    },
    body: new URLSearchParams({
      name: 'Fulano de Tal',
      email: 'fulano@exemplo.com',
      cpf: '529.982.247-25',
      idempotency_key: randomUUID(),
    }).toString(),
  });
  assert.equal(res.status, 303);
  const location = res.headers.get('location') ?? '';
  const match = /^\/pedido\/([0-9a-f-]{36})$/.exec(location);
  assert.ok(match, `location inesperado: "${location}"`);
  const orderId = match[1];
  const { rows } = await query<{ gateway_payment_id: string }>(
    `SELECT gateway_payment_id FROM payment_attempts
      WHERE order_id = $1 ORDER BY attempt_no DESC LIMIT 1`,
    [orderId],
  );
  assert.equal(rows.length, 1);
  return { orderId, paymentId: rows[0].gateway_payment_id };
}

async function statusDe(orderId: string): Promise<{
  orderStatus: string;
  attemptStatus: string;
}> {
  const { rows: pedidos } = await query<{ status: string }>(
    'SELECT status FROM orders WHERE id = $1',
    [orderId],
  );
  const { rows: tentativas } = await query<{ status: string }>(
    `SELECT status FROM payment_attempts
      WHERE order_id = $1 ORDER BY attempt_no DESC LIMIT 1`,
    [orderId],
  );
  return {
    orderStatus: pedidos[0].status,
    attemptStatus: tentativas[0].status,
  };
}

async function contaEventos(dedupeKey: string): Promise<number> {
  const { rows } = await query<{ n: number }>(
    'SELECT COUNT(*)::int AS n FROM webhook_events WHERE dedupe_key = $1',
    [dedupeKey],
  );
  return rows[0].n;
}

// --- assinatura (unidade) -------------------------------------------------

test('parseSignatureHeader extrai t e v1; rejeita formatos inválidos', () => {
  const parsed = parseSignatureHeader('t=1700000000,v1=ab12cd');
  assert.deepEqual(parsed, { t: 1700000000, v1: 'ab12cd' });

  assert.equal(parseSignatureHeader(undefined), null);
  assert.equal(parseSignatureHeader(''), null);
  assert.equal(parseSignatureHeader('v1=ab12'), null);
  assert.equal(parseSignatureHeader('t=abc,v1=ab12'), null);
  assert.equal(parseSignatureHeader('t=1700000000'), null);
  assert.equal(parseSignatureHeader('t=1700000000,v1=zzz'), null);
});

test('verifySignature aceita assinatura correta e rejeita adulterações', () => {
  const raw = Buffer.from('{"a":1}', 'utf8');
  const t = Math.floor(Date.now() / 1000);
  const parsed = parseSignatureHeader(
    signPayload(raw, config.webhookSecret, t),
  );
  assert.ok(parsed);
  const { v1 } = parsed;

  assert.equal(verifySignature(raw, { t, v1 }, config.webhookSecret), true);
  // Corpo adulterado depois de assinado.
  assert.equal(
    verifySignature(Buffer.from('{"a":2}'), { t, v1 }, config.webhookSecret),
    false,
  );
  // Segredo errado.
  assert.equal(verifySignature(raw, { t, v1 }, 'outro-segredo'), false);
  // Timestamp fora da janela de 300s.
  assert.equal(
    verifySignature(raw, { t: t - 301, v1 }, config.webhookSecret),
    false,
  );
  assert.equal(
    verifySignature(raw, { t: t + 301, v1 }, config.webhookSecret),
    false,
  );
  // t adulterado dentro da janela: como v1 = HMAC(t.corpo), reescrever o
  // timestamp invalida a assinatura; a janela de replay não é contornável.
  assert.equal(
    verifySignature(raw, { t: t + 5, v1 }, config.webhookSecret),
    false,
  );
  assert.equal(
    verifySignature(raw, { t: t - 5, v1 }, config.webhookSecret),
    false,
  );
  // Header malformado não passa.
  assert.equal(verifySignature(raw, 'lixo', config.webhookSecret), false);
});

// --- endpoint /webhooks/jf ------------------------------------------------

test('evento approved válido → attempt e pedido aprovados, {"result":"success"}', async () => {
  const { orderId, paymentId } = await criaPedido();
  const raw = corpoEvento(paymentId, 'approved');

  const res = await postWebhook(raw, cabecalhoAssinatura(raw));

  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { result: 'success' });

  const { orderStatus, attemptStatus } = await statusDe(orderId);
  assert.equal(orderStatus, 'approved');
  assert.equal(attemptStatus, 'approved');
  assert.equal(await contaEventos(`${paymentId}:approved`), 1);
});

test('replay do mesmo evento → success e nenhuma linha extra em webhook_events', async () => {
  const { paymentId } = await criaPedido();
  const raw = corpoEvento(paymentId, 'approved');

  const res1 = await postWebhook(raw, cabecalhoAssinatura(raw));
  // Replay: evento diferente, mesmo payment_id:status (outro event_id).
  const raw2 = corpoEvento(paymentId, 'approved');
  const res2 = await postWebhook(raw2, cabecalhoAssinatura(raw2));

  assert.equal(res1.status, 200);
  assert.equal(res2.status, 200);
  assert.equal(await contaEventos(`${paymentId}:approved`), 1);
});

test('v1 incorreto → 401 e nada é gravado nem alterado', async () => {
  const { orderId, paymentId } = await criaPedido();
  const raw = corpoEvento(paymentId, 'approved');
  const t = Math.floor(Date.now() / 1000);

  const res = await postWebhook(raw, `t=${t},v1=${'0'.repeat(64)}`);

  assert.equal(res.status, 401);
  const { orderStatus } = await statusDe(orderId);
  assert.equal(orderStatus, 'pending_payment');
  assert.equal(await contaEventos(`${paymentId}:approved`), 0);
});

test('t fora da janela de tolerância → 401', async () => {
  const { paymentId } = await criaPedido();
  const raw = corpoEvento(paymentId, 'approved');
  const tVelho = Math.floor(Date.now() / 1000) - 600;

  const res = await postWebhook(raw, cabecalhoAssinatura(raw, tVelho));

  assert.equal(res.status, 401);
  assert.equal(await contaEventos(`${paymentId}:approved`), 0);
});

test('t adulterado dentro da janela com v1 original → 401', async () => {
  const { paymentId } = await criaPedido();
  const raw = corpoEvento(paymentId, 'approved');
  const original = parseSignatureHeader(cabecalhoAssinatura(raw));
  assert.ok(original);

  // O timestamp faz parte do HMAC: reescrevê-lo invalida o v1 mesmo
  // ficando dentro da tolerância.
  const res = await postWebhook(
    raw,
    `t=${original.t + 10},v1=${original.v1}`,
  );

  assert.equal(res.status, 401);
  assert.equal(await contaEventos(`${paymentId}:approved`), 0);
});

test('declined depois de approved → success mas pedido segue approved (stale)', async () => {
  const { orderId, paymentId } = await criaPedido();
  const aprovado = corpoEvento(paymentId, 'approved');
  await postWebhook(aprovado, cabecalhoAssinatura(aprovado));

  const recusado = corpoEvento(paymentId, 'declined');
  const res = await postWebhook(recusado, cabecalhoAssinatura(recusado));

  assert.equal(res.status, 200);
  const { orderStatus, attemptStatus } = await statusDe(orderId);
  assert.equal(orderStatus, 'approved');
  assert.equal(attemptStatus, 'approved');
});

test('evento atrasado de tentativa antiga não rebaixa pedido com retry em andamento', async () => {
  const { orderId, paymentId } = await criaPedido();
  const recusado = corpoEvento(paymentId, 'declined');
  await postWebhook(recusado, cabecalhoAssinatura(recusado));

  // Retry cria a tentativa 2 e volta o pedido para aguardando pagamento.
  const retry = await fetch(`${baseUrl}/pedido/${orderId}/retry`, {
    method: 'POST',
    redirect: 'manual',
    headers: { origin: baseUrl },
  });
  assert.equal(retry.status, 303);
  assert.equal((await statusDe(orderId)).orderStatus, 'pending_payment');

  // Chega atrasado um "failed" da tentativa 1: a tentativa registra o
  // desfecho, mas o pedido acompanha a tentativa mais recente.
  const falhou = corpoEvento(paymentId, 'failed');
  const res = await postWebhook(falhou, cabecalhoAssinatura(falhou));

  assert.equal(res.status, 200);
  const { rows } = await query<{ status: string }>(
    `SELECT status FROM payment_attempts
      WHERE order_id = $1 ORDER BY attempt_no LIMIT 1`,
    [orderId],
  );
  assert.equal(rows[0].status, 'failed');
  assert.equal((await statusDe(orderId)).orderStatus, 'pending_payment');
});

test('payment_id desconhecido → success (órfão) e evento registrado', async () => {
  const paymentId = `payments_${'f'.repeat(16)}`;
  const raw = corpoEvento(paymentId, 'approved');

  const res = await postWebhook(raw, cabecalhoAssinatura(raw));

  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { result: 'success' });
  assert.equal(await contaEventos(`${paymentId}:approved`), 1);
});

test('corpo malformado ou header de assinatura inválido → 400', async () => {
  const naoJson = 'isso-não-é-json';
  const res1 = await postWebhook(naoJson, cabecalhoAssinatura(naoJson));
  assert.equal(res1.status, 400);

  const valido = corpoEvento('payments_abc', 'approved');
  const res2 = await postWebhook(valido, 'header-sem-formato');
  assert.equal(res2.status, 400);

  const res3 = await postWebhook(valido);
  assert.equal(res3.status, 400);
});

test('status fora do vocabulário JF → 400, sem registrar evento', async () => {
  const { paymentId } = await criaPedido();
  const raw = corpoEvento(paymentId, 'refunded');

  const res = await postWebhook(raw, cabecalhoAssinatura(raw));

  assert.equal(res.status, 400);
  assert.equal(await contaEventos(`${paymentId}:refunded`), 0);
});

// --- applyGatewayEvent (unidade) ------------------------------------------

test('applyGatewayEvent retorna applied/duplicate/stale/orphan conforme o caso', async () => {
  const { paymentId } = await criaPedido();

  const orfao = await applyGatewayEvent({
    eventId: randomUUID(),
    paymentId: `payments_${'e'.repeat(16)}`,
    status: 'approved',
    raw: {},
  });
  assert.equal(orfao, 'orphan');

  const evt = {
    eventId: randomUUID(),
    paymentId,
    status: 'approved',
    raw: {},
  };
  assert.equal(await applyGatewayEvent(evt), 'applied');
  assert.equal(await applyGatewayEvent(evt), 'duplicate');
  assert.equal(
    await applyGatewayEvent({ ...evt, status: 'declined' }),
    'stale',
  );
});

test('applyGatewayEvent rejeita status fora do vocabulário JF', async () => {
  await assert.rejects(
    applyGatewayEvent({
      eventId: randomUUID(),
      paymentId: 'payments_x',
      status: 'charged_back',
      raw: {},
    }),
    EventoInvalidoError,
  );
});

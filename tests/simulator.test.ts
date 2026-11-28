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
import { simulateOutcome } from '../src/simulator/service.js';

let server: Server;
let baseUrl: string;

before(async () => {
  await runMigrations();
  server = createApp().listen(0);
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${port}`;
  // A rota POSTa o webhook assinado em `${config.publicBaseUrl}/webhooks/jf`.
  // Em produção essa URL aponta para o próprio servidor; nos testes o
  // servidor real é o ephemeral, então a config é apontada para ele.
  config.publicBaseUrl = baseUrl;
});

after(async () => {
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  await closePool();
});

// Cria um pedido real via formulário — o mesmo caminho dos testes de
// webhook, com attempt pending e gateway_payment_id do mock.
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

function postSimulate(orderId: string, outcome: string): Promise<Response> {
  return fetch(`${baseUrl}/api/pedidos/${orderId}/simulate`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ outcome }),
  });
}

test('POST simulate approve → 200 e pedido aprovado via pipeline real do webhook', async () => {
  const { orderId, paymentId } = await criaPedido();

  const res = await postSimulate(orderId, 'approve');

  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { result: 'success' });

  const { orderStatus, attemptStatus } = await statusDe(orderId);
  assert.equal(orderStatus, 'approved');
  assert.equal(attemptStatus, 'approved');

  // O evento passou pelo endpoint assinado: a trilha em webhook_events
  // prova que não houve bypass do pipeline.
  const { rows } = await query<{ n: number }>(
    'SELECT COUNT(*)::int AS n FROM webhook_events WHERE dedupe_key = $1',
    [`${paymentId}:approved`],
  );
  assert.equal(rows[0].n, 1);
});

test('POST simulate decline → pedido declined', async () => {
  const { orderId } = await criaPedido();

  const res = await postSimulate(orderId, 'decline');

  assert.equal(res.status, 200);
  const { orderStatus, attemptStatus } = await statusDe(orderId);
  assert.equal(orderStatus, 'declined');
  assert.equal(attemptStatus, 'declined');
});

test('POST simulate cancel → pedido cancelled', async () => {
  const { orderId } = await criaPedido();

  const res = await postSimulate(orderId, 'cancel');

  assert.equal(res.status, 200);
  const { orderStatus } = await statusDe(orderId);
  assert.equal(orderStatus, 'cancelled');
});

test('SIMULATOR_ENABLED=false → 404 como se a rota não existisse', async () => {
  const { orderId } = await criaPedido();

  config.simulatorEnabled = false;
  try {
    const res = await postSimulate(orderId, 'approve');
    assert.equal(res.status, 404);
  } finally {
    config.simulatorEnabled = true;
  }

  const { orderStatus } = await statusDe(orderId);
  assert.equal(orderStatus, 'pending_payment');
});

test('simulate em pedido já aprovado → 409 amigável', async () => {
  const { orderId } = await criaPedido();
  const primeira = await postSimulate(orderId, 'approve');
  assert.equal(primeira.status, 200);

  const res = await postSimulate(orderId, 'decline');

  assert.equal(res.status, 409);
  const { orderStatus } = await statusDe(orderId);
  assert.equal(orderStatus, 'approved');
});

test('outcome fora do enum → 400', async () => {
  const { orderId } = await criaPedido();

  const res = await postSimulate(orderId, 'refund');

  assert.equal(res.status, 400);
  const { orderStatus } = await statusDe(orderId);
  assert.equal(orderStatus, 'pending_payment');
});

test('pedido inexistente → 404', async () => {
  const res = await postSimulate(randomUUID(), 'approve');
  assert.equal(res.status, 404);

  // Id malformado também é 404, sem chegar ao banco.
  const malformado = await postSimulate('nao-e-uuid', 'approve');
  assert.equal(malformado.status, 404);
});

test('simulateOutcome aceita webhookUrl explícita (seam de teste)', async () => {
  const { orderId } = await criaPedido();

  await simulateOutcome(orderId, 'approve', `${baseUrl}/webhooks/jf`);

  const { orderStatus, attemptStatus } = await statusDe(orderId);
  assert.equal(orderStatus, 'approved');
  assert.equal(attemptStatus, 'approved');
});

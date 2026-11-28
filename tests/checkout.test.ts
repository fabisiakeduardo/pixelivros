import './setup.js';

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';

import { createApp } from '../src/app.js';
import { runMigrations } from '../src/db/migrate.js';
import { closePool, query } from '../src/db/pool.js';
import { gateway, GatewayError } from '../src/gateway/index.js';
import type { CreatePaymentInput } from '../src/gateway/types.js';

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

interface PedidoRow {
  id: string;
  customer_cpf: string;
  amount_cents: number;
  status: string;
}

interface AttemptRow {
  order_id: string;
  attempt_no: number;
  gateway_payment_id: string | null;
  status: string;
  pix_code: string | null;
  refuse_reason: string | null;
}

function formBody(overrides: Record<string, string> = {}): string {
  const campos: Record<string, string> = {
    name: 'Fulano de Tal',
    email: 'fulano@exemplo.com',
    cpf: '529.982.247-25',
    idempotency_key: randomUUID(),
    ...overrides,
  };
  return new URLSearchParams(campos).toString();
}

async function postCheckout(body: string): Promise<Response> {
  return fetch(`${baseUrl}/checkout`, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      origin: baseUrl,
    },
    body,
  });
}

function orderIdDaLocation(res: Response): string {
  const location = res.headers.get('location') ?? '';
  const match = /^\/pedido\/([0-9a-f-]{36})$/.exec(location);
  assert.ok(match, `location inesperado: "${location}"`);
  return match[1];
}

async function buscaPedido(id: string): Promise<PedidoRow> {
  const { rows } = await query<PedidoRow>(
    'SELECT * FROM orders WHERE id = $1',
    [id],
  );
  assert.equal(rows.length, 1, `pedido ${id} não encontrado`);
  return rows[0];
}

async function buscaTentativas(orderId: string): Promise<AttemptRow[]> {
  const { rows } = await query<AttemptRow>(
    'SELECT * FROM payment_attempts WHERE order_id = $1 ORDER BY attempt_no',
    [orderId],
  );
  return rows;
}

test('GET /checkout responde 200 com formulário e idempotency_key', async () => {
  const res = await fetch(`${baseUrl}/checkout`);
  const html = await res.text();

  assert.equal(res.status, 200);
  assert.match(html, /name="idempotency_key"/);
  assert.match(html, /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/);
  assert.match(html, /action="\/checkout"/);
});

test('POST /checkout cria pedido pending_payment + attempt pending com payments_*', async () => {
  const res = await postCheckout(formBody());

  assert.equal(res.status, 303);
  const orderId = orderIdDaLocation(res);

  const pedido = await buscaPedido(orderId);
  assert.equal(pedido.status, 'pending_payment');
  assert.equal(pedido.amount_cents, 1990);
  // CPF persistido normalizado, sem máscara.
  assert.equal(pedido.customer_cpf, '52998224725');

  const tentativas = await buscaTentativas(orderId);
  assert.equal(tentativas.length, 1);
  assert.equal(tentativas[0].attempt_no, 1);
  assert.equal(tentativas[0].status, 'pending');
  assert.match(tentativas[0].gateway_payment_id ?? '', /^payments_[0-9a-f]{16}$/);
  assert.match(
    tentativas[0].pix_code ?? '',
    /^SIMULATED_PIX_NOT_PAYABLE_payments_/,
  );
});

test('repost com a mesma idempotency_key retorna o mesmo pedido, 1 attempt, gateway 1x', async () => {
  const original = gateway.createPayment;
  let chamadas = 0;
  gateway.createPayment = (input: CreatePaymentInput) => {
    chamadas += 1;
    return original.call(gateway, input);
  };

  const key = randomUUID();
  try {
    const res1 = await postCheckout(formBody({ idempotency_key: key }));
    const res2 = await postCheckout(formBody({ idempotency_key: key }));

    assert.equal(res1.status, 303);
    assert.equal(res2.status, 303);
    const orderId = orderIdDaLocation(res1);
    assert.equal(orderIdDaLocation(res2), orderId);

    const tentativas = await buscaTentativas(orderId);
    assert.equal(tentativas.length, 1);
    assert.equal(chamadas, 1);
  } finally {
    gateway.createPayment = original;
  }
});

test('campo amount enviado pelo cliente é ignorado — preço sai do banco', async () => {
  const res = await postCheckout(`${formBody()}&amount=999999`);

  assert.equal(res.status, 303);
  const pedido = await buscaPedido(orderIdDaLocation(res));
  assert.equal(pedido.amount_cents, 1990);
});

test('CPF inválido → 422 re-render do formulário, sem pedido nem cobrança', async () => {
  const original = gateway.createPayment;
  let chamadas = 0;
  gateway.createPayment = (input: CreatePaymentInput) => {
    chamadas += 1;
    return original.call(gateway, input);
  };

  const key = randomUUID();
  try {
    const res = await postCheckout(
      formBody({ cpf: '111.111.111-11', idempotency_key: key }),
    );
    const html = await res.text();

    assert.equal(res.status, 422);
    assert.match(html, /CPF inválido/);
    assert.equal(chamadas, 0);

    const { rows } = await query<{ n: number }>(
      'SELECT COUNT(*)::int AS n FROM orders WHERE idempotency_key = $1',
      [key],
    );
    assert.equal(rows[0].n, 0);
  } finally {
    gateway.createPayment = original;
  }
});

test('GET /pedido/:id mostra status e código pix do pedido', async () => {
  const res = await postCheckout(formBody());
  assert.equal(res.status, 303);
  const orderId = orderIdDaLocation(res);

  const pagina = await fetch(`${baseUrl}/pedido/${orderId}`);
  const html = await pagina.text();

  assert.equal(pagina.status, 200);
  assert.match(html, /Aguardando pagamento/);
  assert.match(html, /SIMULATED_PIX_NOT_PAYABLE_payments_/);
});

test('GET /api/pedidos/:id/status responde JSON com status do pedido e da tentativa', async () => {
  const res = await postCheckout(formBody());
  assert.equal(res.status, 303);
  const orderId = orderIdDaLocation(res);

  const api = await fetch(`${baseUrl}/api/pedidos/${orderId}/status`);
  const body = (await api.json()) as Record<string, unknown>;

  assert.equal(api.status, 200);
  assert.equal(body.status, 'pending_payment');
  assert.equal(body.attemptStatus, 'pending');
  assert.match(String(body.pixCode), /^SIMULATED_PIX_NOT_PAYABLE_payments_/);
});

test('GET /api/pedidos/:id/status de pedido inexistente → 404', async () => {
  const api = await fetch(`${baseUrl}/api/pedidos/${randomUUID()}/status`);

  assert.equal(api.status, 404);
});

test('POST /pedido/:id/retry cria nova attempt_no=2 e volta 303', async () => {
  const res = await postCheckout(formBody());
  assert.equal(res.status, 303);
  const orderId = orderIdDaLocation(res);

  const retry = await fetch(`${baseUrl}/pedido/${orderId}/retry`, {
    method: 'POST',
    redirect: 'manual',
    headers: { origin: baseUrl },
  });

  assert.equal(retry.status, 303);
  assert.equal(retry.headers.get('location'), `/pedido/${orderId}`);

  const tentativas = await buscaTentativas(orderId);
  assert.equal(tentativas.length, 2);
  assert.equal(tentativas[1].attempt_no, 2);
  assert.equal(tentativas[1].status, 'pending');
  assert.match(tentativas[1].gateway_payment_id ?? '', /^payments_/);
  assert.notEqual(
    tentativas[1].gateway_payment_id,
    tentativas[0].gateway_payment_id,
  );
});

test('falha do gateway → attempt error com refuse_reason e pedido segue pending_payment', async () => {
  const original = gateway.createPayment;
  gateway.createPayment = () =>
    Promise.reject(
      new GatewayError('sandbox_unavailable', 'gateway indisponível', 503),
    );

  try {
    const res = await postCheckout(formBody());
    assert.equal(res.status, 303);
    const orderId = orderIdDaLocation(res);

    const pedido = await buscaPedido(orderId);
    assert.equal(pedido.status, 'pending_payment');

    const tentativas = await buscaTentativas(orderId);
    assert.equal(tentativas.length, 1);
    assert.equal(tentativas[0].status, 'error');
    assert.equal(tentativas[0].refuse_reason, 'sandbox_unavailable');
    assert.equal(tentativas[0].gateway_payment_id, null);
    assert.equal(tentativas[0].pix_code, null);
  } finally {
    gateway.createPayment = original;
  }
});

test('retry em pedido já aprovado → 409 e nenhuma nova tentativa', async () => {
  const res = await postCheckout(formBody());
  assert.equal(res.status, 303);
  const orderId = orderIdDaLocation(res);

  // Webhook de aprovação chegou antes do retry (simulado direto no banco).
  await query("UPDATE orders SET status = 'approved' WHERE id = $1", [
    orderId,
  ]);

  const original = gateway.createPayment;
  let chamadas = 0;
  gateway.createPayment = (input: CreatePaymentInput) => {
    chamadas += 1;
    return original.call(gateway, input);
  };

  try {
    const retry = await fetch(`${baseUrl}/pedido/${orderId}/retry`, {
      method: 'POST',
      redirect: 'manual',
      headers: { origin: baseUrl },
    });

    assert.equal(retry.status, 409);
    assert.equal(chamadas, 0);

    const tentativas = await buscaTentativas(orderId);
    assert.equal(tentativas.length, 1);
  } finally {
    gateway.createPayment = original;
  }
});

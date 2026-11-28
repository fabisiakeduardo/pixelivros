import './setup.js';

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';

import { gateway } from '../src/gateway/index.js';
import { createJfGateway } from '../src/gateway/jf.js';
import { createMockGateway } from '../src/gateway/mock.js';
import { GatewayError } from '../src/gateway/types.js';

const BASE_URL = 'https://gateway.exemplo.test/api/v1';
const TOKEN = 'jf-token-teste';
const ORDER_ID = '7c9e6679-7425-40de-944b-e07fc1f90ae7';

interface FetchCall {
  url: string;
  init: RequestInit;
}

function stubFetch(
  t: TestContext,
  handler: (call: FetchCall) => Response | Promise<Response>,
): FetchCall[] {
  const calls: FetchCall[] = [];
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const call: FetchCall = { url: String(url), init: init ?? {} };
    calls.push(call);
    return handler(call);
  }) as typeof fetch;
  return calls;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

// --- Mock ---

test('mock: createPayment retorna pending com id e pix_code no formato do gateway', async () => {
  const client = createMockGateway();

  const result = await client.createPayment({
    amountReais: 19.9,
    reference: ORDER_ID,
    method: 'pix',
  });

  assert.match(result.id, /^payments_[0-9a-f]{16}$/);
  assert.equal(result.status, 'pending');
  assert.equal(result.pixCode, `SIMULATED_PIX_NOT_PAYABLE_${result.id}`);

  const raw = result.raw as Record<string, unknown>;
  assert.equal(raw.id, result.id);
  assert.equal(raw.type, 'payments');
  assert.equal(raw.status, 'pending');
  assert.equal(raw.environment, 'staging');
  assert.equal(raw.simulated, true);
  assert.equal(raw.pix_code, result.pixCode);
  assert.equal(raw.amount, 19.9);
  assert.equal(raw.reference, ORDER_ID);
});

test('mock: ações approve/decline/cancel retornam o status correspondente', async () => {
  const client = createMockGateway();
  const created = await client.createPayment({
    amountReais: 19.9,
    reference: ORDER_ID,
    method: 'pix',
  });

  const approved = await client.performAction(created.id, 'approve');
  assert.equal(approved.id, created.id);
  assert.equal(approved.status, 'approved');

  const declined = await client.performAction(created.id, 'decline');
  assert.equal(declined.status, 'declined');

  const cancelled = await client.performAction(created.id, 'cancel');
  assert.equal(cancelled.status, 'cancelled');
});

test('mock: getPayment reflete o último status conhecido', async () => {
  const client = createMockGateway();
  const created = await client.createPayment({
    amountReais: 19.9,
    reference: ORDER_ID,
    method: 'pix',
  });

  assert.equal((await client.getPayment(created.id)).status, 'pending');
  await client.performAction(created.id, 'approve');
  assert.equal((await client.getPayment(created.id)).status, 'approved');
});

test('mock: amount inválido rejeita como request_error', async () => {
  const client = createMockGateway();

  await assert.rejects(
    client.createPayment({ amountReais: 0, reference: ORDER_ID, method: 'pix' }),
    (err: unknown) => {
      assert.ok(err instanceof GatewayError);
      assert.equal(err.code, 'request_error');
      return true;
    },
  );
});

// --- Cliente JF (fetch stubado, sem chamada real) ---

test('jf: createPayment monta URL, headers e corpo corretos', async (t) => {
  const calls = stubFetch(t, () =>
    jsonResponse(
      {
        id: 'payments_0123456789abcdef',
        type: 'payments',
        status: 'pending',
        pix_code: 'SIMULATED_PIX_NOT_PAYABLE_payments_0123456789abcdef',
      },
      201,
    ),
  );
  const client = createJfGateway({ baseUrl: BASE_URL, token: TOKEN });

  const result = await client.createPayment({
    amountReais: 19.9,
    reference: ORDER_ID,
    method: 'pix',
    description: 'E-book Pixelivros',
    metadata: { origem: 'teste' },
  });

  assert.equal(result.id, 'payments_0123456789abcdef');
  assert.equal(result.status, 'pending');
  assert.equal(
    result.pixCode,
    'SIMULATED_PIX_NOT_PAYABLE_payments_0123456789abcdef',
  );

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `${BASE_URL}/payments`);
  assert.equal(calls[0].init.method, 'POST');

  const headers = calls[0].init.headers as Record<string, string>;
  assert.equal(headers.Authorization, `Bearer ${TOKEN}`);
  assert.equal(headers['Content-Type'], 'application/json');

  assert.deepEqual(JSON.parse(String(calls[0].init.body)), {
    amount: 19.9,
    currency: 'BRL',
    method: 'pix',
    reference: ORDER_ID,
    status: 'pending',
    description: 'E-book Pixelivros',
    metadata: { origem: 'teste' },
  });
});

test('jf: performAction posta em /payments/:id/:action', async (t) => {
  const calls = stubFetch(t, () =>
    jsonResponse({ id: 'payments_0123456789abcdef', status: 'approved' }),
  );
  const client = createJfGateway({ baseUrl: BASE_URL, token: TOKEN });

  const result = await client.performAction('payments_0123456789abcdef', 'approve');

  assert.equal(calls.length, 1);
  assert.equal(
    calls[0].url,
    `${BASE_URL}/payments/payments_0123456789abcdef/approve`,
  );
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(result.id, 'payments_0123456789abcdef');
  assert.equal(result.status, 'approved');
});

test('jf: getPayment faz GET em /payments/:id', async (t) => {
  const calls = stubFetch(t, () =>
    jsonResponse({
      id: 'payments_0123456789abcdef',
      status: 'declined',
      pix_code: 'SIMULATED_PIX_NOT_PAYABLE_payments_0123456789abcdef',
    }),
  );
  const client = createJfGateway({ baseUrl: BASE_URL, token: TOKEN });

  const result = await client.getPayment('payments_0123456789abcdef');

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `${BASE_URL}/payments/payments_0123456789abcdef`);
  assert.equal(calls[0].init.method ?? 'GET', 'GET');
  assert.equal(result.status, 'declined');
  assert.equal(
    result.pixCode,
    'SIMULATED_PIX_NOT_PAYABLE_payments_0123456789abcdef',
  );
});

test('jf: resposta 401 vira GatewayError com code invalid_token', async (t) => {
  stubFetch(t, () => jsonResponse({ error: 'invalid_token' }, 401));
  const client = createJfGateway({ baseUrl: BASE_URL, token: TOKEN });

  await assert.rejects(
    client.createPayment({ amountReais: 19.9, reference: ORDER_ID, method: 'pix' }),
    (err: unknown) => {
      assert.ok(err instanceof GatewayError);
      assert.equal(err.code, 'invalid_token');
      assert.equal(err.httpStatus, 401);
      return true;
    },
  );
});

test('jf: resposta 503 vira GatewayError com code sandbox_unavailable', async (t) => {
  stubFetch(t, () => jsonResponse({ error: 'sandbox_unavailable' }, 503));
  const client = createJfGateway({ baseUrl: BASE_URL, token: TOKEN });

  await assert.rejects(
    client.getPayment('payments_0123456789abcdef'),
    (err: unknown) => {
      assert.ok(err instanceof GatewayError);
      assert.equal(err.code, 'sandbox_unavailable');
      assert.equal(err.httpStatus, 503);
      return true;
    },
  );
});

test('jf: erro HTTP sem campo error usa code http_<status>', async (t) => {
  stubFetch(t, () => new Response('oops', { status: 500 }));
  const client = createJfGateway({ baseUrl: BASE_URL, token: TOKEN });

  await assert.rejects(
    client.getPayment('payments_0123456789abcdef'),
    (err: unknown) => {
      assert.ok(err instanceof GatewayError);
      assert.equal(err.code, 'http_500');
      assert.equal(err.httpStatus, 500);
      return true;
    },
  );
});

test('jf: abort do fetch vira GatewayError com code timeout', async (t) => {
  stubFetch(t, () => {
    throw Object.assign(new Error('The operation was aborted'), {
      name: 'AbortError',
    });
  });
  const client = createJfGateway({ baseUrl: BASE_URL, token: TOKEN });

  await assert.rejects(
    client.createPayment({ amountReais: 19.9, reference: ORDER_ID, method: 'pix' }),
    (err: unknown) => {
      assert.ok(err instanceof GatewayError);
      assert.equal(err.code, 'timeout');
      return true;
    },
  );
});

// --- Seletor por GATEWAY_MODE ---

test('gateway exportado seleciona o mock quando GATEWAY_MODE=mock (default)', async () => {
  const result = await gateway.createPayment({
    amountReais: 19.9,
    reference: ORDER_ID,
    method: 'pix',
  });

  assert.match(result.id, /^payments_[0-9a-f]{16}$/);
  assert.equal(result.status, 'pending');
});

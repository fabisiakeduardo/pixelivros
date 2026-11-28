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
import { closePool } from '../src/db/pool.js';
import { simulateOutcome } from '../src/simulator/service.js';

let server: Server;
let baseUrl: string;

before(async () => {
  await runMigrations();
  server = createApp().listen(0);
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${port}`;
  // O simulador POSTa o webhook em `${config.publicBaseUrl}/webhooks/jf`
  // — aponta para o servidor ephemeral, como nos testes do simulador.
  config.publicBaseUrl = baseUrl;
});

after(async () => {
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  await closePool();
});

// Pedido real pelo formulário: fica pending_payment com attempt pending.
async function criaPedido(): Promise<string> {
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
  return match[1];
}

test('pedido aprovado → 200 application/pdf com bytes %PDF e attachment', async () => {
  const orderId = await criaPedido();
  await simulateOutcome(orderId, 'approve', `${baseUrl}/webhooks/jf`);

  const res = await fetch(`${baseUrl}/pedido/${orderId}/download`);

  assert.equal(res.status, 200);
  const contentType = res.headers.get('content-type') ?? '';
  assert.match(contentType, /application\/pdf/);
  const disposition = res.headers.get('content-disposition') ?? '';
  assert.match(disposition, /attachment/);
  assert.match(disposition, /filename="[^"]+\.pdf"/);

  const bytes = new Uint8Array(await res.arrayBuffer());
  const cabecalho = Buffer.from(bytes.subarray(0, 5)).toString('latin1');
  assert.equal(cabecalho, '%PDF-');
});

test('pedido pendente → 403 com página amigável (sem PDF)', async () => {
  const orderId = await criaPedido();

  const res = await fetch(`${baseUrl}/pedido/${orderId}/download`);

  assert.equal(res.status, 403);
  const contentType = res.headers.get('content-type') ?? '';
  assert.match(contentType, /text\/html/);
  const html = await res.text();
  assert.match(html, /confirma.*o do pagamento/i);
  assert.doesNotMatch(html, /%PDF/);
});

test('pedido recusado → 403 amigável', async () => {
  const orderId = await criaPedido();
  await simulateOutcome(orderId, 'decline', `${baseUrl}/webhooks/jf`);

  const res = await fetch(`${baseUrl}/pedido/${orderId}/download`);

  assert.equal(res.status, 403);
  const html = await res.text();
  assert.match(html, /confirma.*o do pagamento/i);
});

test('pedido inexistente → 404 amigável; id malformado também', async () => {
  const res = await fetch(`${baseUrl}/pedido/${randomUUID()}/download`);
  assert.equal(res.status, 404);
  const html = await res.text();
  assert.match(html, /Pedido n.*o encontrado/i);

  const malformado = await fetch(`${baseUrl}/pedido/nao-e-uuid/download`);
  assert.equal(malformado.status, 404);
});

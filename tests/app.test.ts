import './setup.js';

import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';

import { createApp } from '../src/app.js';
import { runMigrations } from '../src/db/migrate.js';
import { closePool } from '../src/db/pool.js';

let server: Server;
let baseUrl: string;

before(async () => {
  // Garante schema + seed do produto antes de servir a aplicação.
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

test('GET / responde 200 com o título do produto', async () => {
  const res = await fetch(`${baseUrl}/`);
  const html = await res.text();

  assert.equal(res.status, 200);
  assert.match(html, /Guia Prático de Pagamentos Pix/);
  assert.match(html, /R\$ 19,90/);
});

test('GET /healthz responde 200 ok', async () => {
  const res = await fetch(`${baseUrl}/healthz`);

  assert.equal(res.status, 200);
  assert.equal(await res.text(), 'ok');
});

test('POST em rota de formulário sem Origin nem Referer → 403', async () => {
  const res = await fetch(`${baseUrl}/checkout`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'name=Fulano+de+Tal&email=fulano%40exemplo.com&cpf=12345678909',
  });

  assert.equal(res.status, 403);
});

test('POST com Origin do mesmo host passa pelo originCheck', async () => {
  const res = await fetch(`${baseUrl}/checkout`, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      origin: baseUrl,
    },
    body: 'name=Fulano+de+Tal&email=fulano%40exemplo.com&cpf=12345678909',
  });

  // Passou pelo originCheck e caiu na validação do handler: o corpo não
  // traz idempotency_key, então o schema rejeita com 422.
  assert.equal(res.status, 422);
});

test('rota inexistente responde 404', async () => {
  const res = await fetch(`${baseUrl}/nao-existe`);

  assert.equal(res.status, 404);
});

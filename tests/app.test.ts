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

test('POST sem Origin/Referer passa pelo originCheck (sem sinal cross-origin)', async () => {
  const res = await fetch(`${baseUrl}/checkout`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'name=Fulano+de+Tal&email=fulano%40exemplo.com&cpf=12345678909',
  });

  // Passou pelo originCheck e caiu na validação do handler: o corpo não
  // traz idempotency_key, então o schema rejeita com 422.
  assert.equal(res.status, 422);
});

test('POST com Origin "null" (navegador com privacidade reforçada) passa', async () => {
  const res = await fetch(`${baseUrl}/checkout`, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      origin: 'null',
    },
    body: 'name=Fulano+de+Tal&email=fulano%40exemplo.com&cpf=12345678909',
  });

  assert.equal(res.status, 422);
});

test('POST com Origin de outro host → 403', async () => {
  const res = await fetch(`${baseUrl}/checkout`, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      origin: 'https://site-malicioso.example',
    },
    body: 'name=Fulano+de+Tal&email=fulano%40exemplo.com&cpf=12345678909',
  });

  assert.equal(res.status, 403);
});

test('POST com Sec-Fetch-Site cross-site → 403', async () => {
  const res = await fetch(`${baseUrl}/checkout`, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'sec-fetch-site': 'cross-site',
    },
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

// --- Páginas e elementos de UX ---

test('GET / responde 200 com link para meus pedidos', async () => {
  const res = await fetch(`${baseUrl}/`);
  const html = await res.text();

  assert.equal(res.status, 200);
  assert.match(html, /href="\/meus-pedidos"/);
});

test('GET /checkout responde 200 com os campos do formulário', async () => {
  const res = await fetch(`${baseUrl}/checkout`);
  const html = await res.text();

  assert.equal(res.status, 200);
  assert.match(html, /name="name"/);
  assert.match(html, /name="email"/);
  assert.match(html, /name="cpf"/);
  assert.match(html, /name="idempotency_key"/);
  assert.match(html, /type="submit"/);
  // JS externo (CSP proíbe inline): máscara de CPF + trava do submit.
  assert.match(html, /src="\/js\/checkout\.js"/);
});

async function criaPedido(email = 'lista@exemplo.com'): Promise<string> {
  const res = await fetch(`${baseUrl}/checkout`, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      origin: baseUrl,
    },
    body: new URLSearchParams({
      name: 'Fulano de Tal',
      email,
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

test('GET /meus-pedidos responde 200 com formulário de consulta por e-mail', async () => {
  const res = await fetch(`${baseUrl}/meus-pedidos`);
  const html = await res.text();

  assert.equal(res.status, 200);
  assert.match(html, /name="email"/);
  assert.match(html, /Meus pedidos/);
});

test('GET /meus-pedidos?email= lista os pedidos do comprador com links', async () => {
  const orderId = await criaPedido('lista@exemplo.com');

  const res = await fetch(
    `${baseUrl}/meus-pedidos?email=${encodeURIComponent('lista@exemplo.com')}`,
  );
  const html = await res.text();

  assert.equal(res.status, 200);
  assert.match(html, new RegExp(`href="/pedido/${orderId}"`));
  assert.match(html, /Aguardando pagamento/);
});

test('GET /meus-pedidos com e-mail sem pedidos mostra mensagem amigável', async () => {
  const res = await fetch(
    `${baseUrl}/meus-pedidos?email=${encodeURIComponent('ninguem@exemplo.com')}`,
  );
  const html = await res.text();

  assert.equal(res.status, 200);
  assert.match(html, /Nenhum pedido encontrado/);
});

test('GET /pedido/:id de pedido inexistente → 404 amigável', async () => {
  const res = await fetch(`${baseUrl}/pedido/${randomUUID()}`);
  const html = await res.text();

  assert.equal(res.status, 404);
  assert.match(html, /Pedido não encontrado/);
});

test('página do pedido pendente mostra pix copiável e ativa polling', async () => {
  const orderId = await criaPedido('pendente@exemplo.com');

  const res = await fetch(`${baseUrl}/pedido/${orderId}`);
  const html = await res.text();

  assert.equal(res.status, 200);
  assert.match(html, /data-copiar-pix/);
  assert.match(html, /Aguardando pagamento/);
  assert.match(html, /src="\/js\/pedido\.js"/);
});

test('página do pedido pendente renderiza o QR code do pix_code', async () => {
  const orderId = await criaPedido('qr@exemplo.com');

  const res = await fetch(`${baseUrl}/pedido/${orderId}`);
  const html = await res.text();

  assert.equal(res.status, 200);
  assert.match(html, /data:image\/png;base64/);
});

test('pedido recusado mostra motivo e formulário de retentativa', async () => {
  const orderId = await criaPedido('recusado@exemplo.com');
  await query("UPDATE orders SET status = 'declined' WHERE id = $1", [
    orderId,
  ]);
  await query(
    `UPDATE payment_attempts
        SET status = 'declined', refuse_reason = 'saldo_insuficiente'
      WHERE order_id = $1`,
    [orderId],
  );

  const res = await fetch(`${baseUrl}/pedido/${orderId}`);
  const html = await res.text();

  assert.equal(res.status, 200);
  assert.match(html, /Pagamento recusado/);
  assert.match(html, /saldo_insuficiente/);
  assert.match(html, /action="\/pedido\/[0-9a-f-]{36}\/retry"/);
  assert.match(html, /Tentar novamente/);
});

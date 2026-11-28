import './setup.js';

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';

import { runMigrations } from '../src/db/migrate.js';
import { closePool, query } from '../src/db/pool.js';

const TABELAS_ESPERADAS = [
  'orders',
  'payment_attempts',
  'products',
  'schema_migrations',
  'webhook_events',
];

before(async () => {
  // Banco exclusivo de dev/testes: recria o schema para garantir que o
  // teste parte sempre de um banco vazio.
  await query('DROP SCHEMA public CASCADE');
  await query('CREATE SCHEMA public');
});

after(async () => {
  await closePool();
});

test('runMigrations aplica o schema inicial', async () => {
  const aplicadas = await runMigrations();
  assert.deepEqual(aplicadas, [
    '001_init',
    '002_webhook_events_drop_signature_ok',
  ]);

  const { rows } = await query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema = 'public'
     ORDER BY table_name`,
  );
  assert.deepEqual(
    rows.map((r) => r.table_name),
    TABELAS_ESPERADAS,
  );
});

test('runMigrations é idempotente', async () => {
  const reaplicadas = await runMigrations();
  assert.deepEqual(reaplicadas, []);

  const { rows } = await query<{ total: string }>(
    'SELECT count(*) AS total FROM schema_migrations',
  );
  assert.equal(rows[0].total, '2');
});

test('seed do e-book existe com preço em centavos', async () => {
  const { rows } = await query<{ title: string; price_cents: number }>(
    'SELECT title, price_cents FROM products',
  );

  assert.equal(rows.length, 1);
  assert.equal(rows[0].title, 'Guia Prático de Pagamentos Pix');
  assert.equal(rows[0].price_cents, 1990);
});

test('orders rejeita status fora do conjunto definido', async () => {
  await assert.rejects(
    query(
      `INSERT INTO orders (id, product_id, customer_name, customer_email,
                           customer_cpf, amount_cents, status, idempotency_key)
       VALUES ($1, (SELECT id FROM products LIMIT 1), 'Fulano de Tal',
               'fulano@exemplo.com', '12345678909', 1990, 'em_analise', $2)`,
      [randomUUID(), randomUUID()],
    ),
    /orders_status_check/,
  );
});

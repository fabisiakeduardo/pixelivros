import './setup.js';

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { formatBRL, toGatewayAmount } from '../src/lib/money.js';

test('formatBRL exibe valor em pt-BR', () => {
  assert.equal(formatBRL(1990), 'R$ 19,90');
  assert.equal(formatBRL(0), 'R$ 0,00');
  assert.equal(formatBRL(5), 'R$ 0,05');
  assert.equal(formatBRL(123456), 'R$ 1.234,56');
});

test('toGatewayAmount converte centavos para reais', () => {
  assert.equal(toGatewayAmount(1990), 19.9);
  assert.equal(toGatewayAmount(0), 0);
  assert.equal(toGatewayAmount(5), 0.05);
  assert.equal(toGatewayAmount(1999), 19.99);
});

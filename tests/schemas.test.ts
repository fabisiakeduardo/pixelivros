import './setup.js';

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { checkoutSchema } from '../src/lib/schemas.js';

const validPayload = {
  name: 'Maria Silva',
  email: 'maria@exemplo.com',
  cpf: '529.982.247-25',
  idempotency_key: 'f47ac10b-58cc-4372-a567-0e02b2c3d479',
};

test('payload válido passa no checkoutSchema', () => {
  const parsed = checkoutSchema.safeParse(validPayload);

  assert.equal(parsed.success, true);
});

test('nome fora do intervalo 3–120 é rejeitado', () => {
  assert.equal(
    checkoutSchema.safeParse({ ...validPayload, name: 'An' }).success,
    false,
  );
  assert.equal(
    checkoutSchema.safeParse({ ...validPayload, name: 'x'.repeat(121) }).success,
    false,
  );
  assert.equal(
    checkoutSchema.safeParse({ ...validPayload, name: 'Ana' }).success,
    true,
  );
  assert.equal(
    checkoutSchema.safeParse({ ...validPayload, name: 'x'.repeat(120) }).success,
    true,
  );
});

test('email inválido é rejeitado', () => {
  assert.equal(
    checkoutSchema.safeParse({ ...validPayload, email: 'nao-e-email' }).success,
    false,
  );
});

test('CPF inválido é rejeitado pelo refine', () => {
  assert.equal(
    checkoutSchema.safeParse({ ...validPayload, cpf: '11111111111' }).success,
    false,
  );
  assert.equal(
    checkoutSchema.safeParse({ ...validPayload, cpf: '529.982.247-24' }).success,
    false,
  );
});

test('idempotency_key precisa ser uuid', () => {
  assert.equal(
    checkoutSchema.safeParse({ ...validPayload, idempotency_key: 'abc' })
      .success,
    false,
  );
});

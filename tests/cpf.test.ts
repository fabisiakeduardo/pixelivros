import './setup.js';

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { isValidCpf } from '../src/lib/cpf.js';

test('CPF válido sem máscara', () => {
  assert.equal(isValidCpf('52998224725'), true);
  assert.equal(isValidCpf('11144477735'), true);
});

test('CPF válido com máscara', () => {
  assert.equal(isValidCpf('529.982.247-25'), true);
  assert.equal(isValidCpf('111.444.777-35'), true);
});

test('CPF com dígito verificador errado é inválido', () => {
  assert.equal(isValidCpf('529.982.247-24'), false);
  assert.equal(isValidCpf('529.982.247-15'), false);
  assert.equal(isValidCpf('52998224726'), false);
});

test('sequências de dígitos iguais são rejeitadas', () => {
  assert.equal(isValidCpf('11111111111'), false);
  assert.equal(isValidCpf('00000000000'), false);
  assert.equal(isValidCpf('999.999.999-99'), false);
});

test('tamanho errado é rejeitado', () => {
  assert.equal(isValidCpf(''), false);
  assert.equal(isValidCpf('123'), false);
  assert.equal(isValidCpf('5299822472'), false);
  assert.equal(isValidCpf('529982247250'), false);
});

test('entrada sem dígitos suficientes é rejeitada', () => {
  assert.equal(isValidCpf('abc.def.ghi-jk'), false);
  assert.equal(isValidCpf('...---'), false);
});

import './setup.js';

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { loadConfig } from '../src/config.js';

test('mode mock não exige token do gateway', () => {
  const config = loadConfig({ GATEWAY_MODE: 'mock', WEBHOOK_SECRET: 'segredo' });

  assert.equal(config.gateway.mode, 'mock');
  assert.equal(config.gateway.token, '');
});

test('mode live sem token falha', () => {
  assert.throws(
    () => loadConfig({ GATEWAY_MODE: 'live', WEBHOOK_SECRET: 'segredo' }),
    /JF_GATEWAY_TOKEN/,
  );
});

test('mode live com token carrega normalmente', () => {
  const config = loadConfig({
    GATEWAY_MODE: 'live',
    JF_GATEWAY_TOKEN: 'jf-token-123',
    WEBHOOK_SECRET: 'segredo',
  });

  assert.equal(config.gateway.mode, 'live');
  assert.equal(config.gateway.token, 'jf-token-123');
});

test('WEBHOOK_SECRET é obrigatória em qualquer modo', () => {
  assert.throws(() => loadConfig({}), /WEBHOOK_SECRET/);
  assert.throws(() => loadConfig({ GATEWAY_MODE: 'mock' }), /WEBHOOK_SECRET/);
  assert.throws(
    () => loadConfig({ GATEWAY_MODE: 'live', JF_GATEWAY_TOKEN: 'jf-token-123' }),
    /WEBHOOK_SECRET/,
  );
});

test('aplica defaults documentados quando env está vazio', () => {
  const config = loadConfig({ WEBHOOK_SECRET: 'segredo' });

  assert.equal(config.port, 3000);
  assert.equal(config.gateway.mode, 'mock');
  assert.equal(config.gateway.baseUrl, 'https://www.juntosefaz.com.br/gateway/api/v1');
  assert.equal(config.webhookSecret, 'segredo');
  assert.equal(config.publicBaseUrl, 'http://localhost:3000');
  assert.equal(config.simulatorEnabled, true);
});

test('valores de env sobrescrevem os defaults', () => {
  const config = loadConfig({
    PORT: '8080',
    DATABASE_URL: 'postgres://u:p@db:5432/loja',
    JF_GATEWAY_BASE_URL: 'https://api.juntosefaz.com.br',
    JF_GATEWAY_TOKEN: 'jf-token-123',
    WEBHOOK_SECRET: 'outro-segredo',
    PUBLIC_BASE_URL: 'https://loja.exemplo.com',
    SIMULATOR_ENABLED: 'false',
  });

  assert.equal(config.port, 8080);
  assert.equal(config.databaseUrl, 'postgres://u:p@db:5432/loja');
  assert.equal(config.gateway.baseUrl, 'https://api.juntosefaz.com.br');
  assert.equal(config.gateway.token, 'jf-token-123');
  assert.equal(config.webhookSecret, 'outro-segredo');
  assert.equal(config.publicBaseUrl, 'https://loja.exemplo.com');
  assert.equal(config.simulatorEnabled, false);
});

test('valores inválidos falham com erro claro', () => {
  assert.throws(
    () => loadConfig({ GATEWAY_MODE: 'staging', WEBHOOK_SECRET: 'segredo' }),
    /GATEWAY_MODE/,
  );
  assert.throws(() => loadConfig({ PORT: 'abc', WEBHOOK_SECRET: 'segredo' }), /PORT/);
  assert.throws(() => loadConfig({ PORT: '0', WEBHOOK_SECRET: 'segredo' }), /PORT/);
});

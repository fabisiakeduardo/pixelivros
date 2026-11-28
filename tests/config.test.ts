import assert from 'node:assert/strict';
import { test } from 'node:test';

import { loadConfig } from '../src/config.js';

test('mode mock não exige credenciais', () => {
  const config = loadConfig({ PAGSMILE_MODE: 'mock' });

  assert.equal(config.pagsmile.mode, 'mock');
  assert.equal(config.pagsmile.appId, '');
  assert.equal(config.pagsmile.secretKey, '');
});

test('mode live sem secret falha', () => {
  assert.throws(
    () => loadConfig({ PAGSMILE_MODE: 'live', PAGSMILE_APP_ID: 'app-123' }),
    /PAGSMILE_SECRET_KEY/,
  );

  assert.throws(
    () => loadConfig({ PAGSMILE_MODE: 'live', PAGSMILE_SECRET_KEY: 'segredo' }),
    /PAGSMILE_APP_ID/,
  );

  assert.throws(() => loadConfig({ PAGSMILE_MODE: 'live' }), /PAGSMILE/);
});

test('mode live com credenciais carrega normalmente', () => {
  const config = loadConfig({
    PAGSMILE_MODE: 'live',
    PAGSMILE_APP_ID: 'app-123',
    PAGSMILE_SECRET_KEY: 'segredo',
  });

  assert.equal(config.pagsmile.mode, 'live');
  assert.equal(config.pagsmile.appId, 'app-123');
  assert.equal(config.pagsmile.secretKey, 'segredo');
});

test('aplica defaults documentados quando env está vazio', () => {
  const config = loadConfig({});

  assert.equal(config.port, 3000);
  assert.equal(config.pagsmile.mode, 'mock');
  assert.equal(config.pagsmile.baseUrl, 'https://gateway-test.pagsmile.com');
  assert.equal(config.publicBaseUrl, 'http://localhost:3000');
  assert.equal(config.simulatorEnabled, true);
  assert.equal(config.reconcileIntervalMs, 60_000);
});

test('valores de env sobrescrevem os defaults', () => {
  const config = loadConfig({
    PORT: '8080',
    DATABASE_URL: 'postgres://u:p@db:5432/loja',
    PAGSMILE_BASE_URL: 'https://gateway.pagsmile.com',
    PUBLIC_BASE_URL: 'https://loja.exemplo.com',
    SIMULATOR_ENABLED: 'false',
    RECONCILE_INTERVAL_MS: '30000',
  });

  assert.equal(config.port, 8080);
  assert.equal(config.databaseUrl, 'postgres://u:p@db:5432/loja');
  assert.equal(config.pagsmile.baseUrl, 'https://gateway.pagsmile.com');
  assert.equal(config.publicBaseUrl, 'https://loja.exemplo.com');
  assert.equal(config.simulatorEnabled, false);
  assert.equal(config.reconcileIntervalMs, 30_000);
});

test('valores inválidos falham com erro claro', () => {
  assert.throws(() => loadConfig({ PAGSMILE_MODE: 'staging' }), /PAGSMILE_MODE/);
  assert.throws(() => loadConfig({ PORT: 'abc' }), /PORT/);
  assert.throws(() => loadConfig({ PORT: '0' }), /PORT/);
  assert.throws(() => loadConfig({ RECONCILE_INTERVAL_MS: '-5' }), /RECONCILE_INTERVAL_MS/);
});

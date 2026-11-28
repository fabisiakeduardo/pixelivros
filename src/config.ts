export type PagsmileMode = 'live' | 'mock';

export interface AppConfig {
  port: number;
  databaseUrl: string;
  pagsmile: {
    appId: string;
    secretKey: string;
    baseUrl: string;
    mode: PagsmileMode;
  };
  publicBaseUrl: string;
  simulatorEnabled: boolean;
  reconcileIntervalMs: number;
}

const DEFAULT_PAGSMILE_BASE_URL = 'https://gateway-test.pagsmile.com';
const DEFAULT_DATABASE_URL = 'postgres://pixelivros:pixelivros@localhost:5432/pixelivros';
const DEFAULT_RECONCILE_INTERVAL_MS = 60_000;

function required(name: string): never {
  throw new Error(`${name} é obrigatória (veja .env.example)`);
}

function parsePort(raw: string | undefined): number {
  if (raw === undefined || raw === '') return 3000;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`PORT inválida: "${raw}" (esperado inteiro entre 1 e 65535)`);
  }
  return port;
}

function parsePositiveInt(name: string, raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} inválida: "${raw}" (esperado inteiro positivo)`);
  }
  return value;
}

function parseBoolean(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined || raw === '') return fallback;
  return raw === 'true' || raw === '1' || raw === 'yes';
}

function parseMode(raw: string | undefined): PagsmileMode {
  const mode = (raw || 'mock').toLowerCase();
  if (mode !== 'live' && mode !== 'mock') {
    throw new Error(`PAGSMILE_MODE inválido: "${raw}" (esperado "live" ou "mock")`);
  }
  return mode;
}

export function loadConfig(env: NodeJS.ProcessEnv): AppConfig {
  const port = parsePort(env.PORT);
  const mode = parseMode(env.PAGSMILE_MODE);

  const appId = env.PAGSMILE_APP_ID || '';
  const secretKey = env.PAGSMILE_SECRET_KEY || '';

  if (mode === 'live') {
    if (!appId) required('PAGSMILE_APP_ID');
    if (!secretKey) required('PAGSMILE_SECRET_KEY');
  }

  return {
    port,
    databaseUrl: env.DATABASE_URL || DEFAULT_DATABASE_URL,
    pagsmile: {
      appId,
      secretKey,
      baseUrl: env.PAGSMILE_BASE_URL || DEFAULT_PAGSMILE_BASE_URL,
      mode,
    },
    publicBaseUrl: env.PUBLIC_BASE_URL || `http://localhost:${port}`,
    simulatorEnabled: parseBoolean(env.SIMULATOR_ENABLED, mode === 'mock'),
    reconcileIntervalMs: parsePositiveInt(
      'RECONCILE_INTERVAL_MS',
      env.RECONCILE_INTERVAL_MS,
      DEFAULT_RECONCILE_INTERVAL_MS,
    ),
  };
}

export const config = loadConfig(process.env);

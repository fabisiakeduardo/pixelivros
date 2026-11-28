export type GatewayMode = 'live' | 'mock';

export interface AppConfig {
  port: number;
  databaseUrl: string;
  gateway: {
    baseUrl: string;
    token: string;
    mode: GatewayMode;
  };
  webhookSecret: string;
  publicBaseUrl: string;
  simulatorEnabled: boolean;
}

const DEFAULT_GATEWAY_BASE_URL = 'https://www.juntosefaz.com.br/gateway/api/v1';
const DEFAULT_DATABASE_URL = 'postgres://pixelivros:pixelivros@localhost:5432/pixelivros';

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

function parseBoolean(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined || raw === '') return fallback;
  return raw === 'true' || raw === '1' || raw === 'yes';
}

function parseMode(raw: string | undefined): GatewayMode {
  const mode = (raw || 'mock').toLowerCase();
  if (mode !== 'live' && mode !== 'mock') {
    throw new Error(`GATEWAY_MODE inválido: "${raw}" (esperado "live" ou "mock")`);
  }
  return mode;
}

export function loadConfig(env: NodeJS.ProcessEnv): AppConfig {
  const port = parsePort(env.PORT);
  const mode = parseMode(env.GATEWAY_MODE);

  const token = env.JF_GATEWAY_TOKEN || '';
  if (mode === 'live' && !token) {
    required('JF_GATEWAY_TOKEN');
  }

  return {
    port,
    databaseUrl: env.DATABASE_URL || DEFAULT_DATABASE_URL,
    gateway: {
      baseUrl: env.JF_GATEWAY_BASE_URL || DEFAULT_GATEWAY_BASE_URL,
      token,
      mode,
    },
    webhookSecret: env.WEBHOOK_SECRET || required('WEBHOOK_SECRET'),
    publicBaseUrl: env.PUBLIC_BASE_URL || `http://localhost:${port}`,
    simulatorEnabled: parseBoolean(env.SIMULATOR_ENABLED, mode === 'mock'),
  };
}

export const config = loadConfig(process.env);

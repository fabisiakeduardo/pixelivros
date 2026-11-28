import { config } from '../config.js';
import { createJfGateway } from './jf.js';
import { createMockGateway } from './mock.js';
import type { GatewayClient } from './types.js';

export const gateway: GatewayClient =
  config.gateway.mode === 'live'
    ? createJfGateway({
        baseUrl: config.gateway.baseUrl,
        token: config.gateway.token,
      })
    : createMockGateway();

export { createJfGateway } from './jf.js';
export { createMockGateway } from './mock.js';
export { GatewayError } from './types.js';
export type {
  ActionResult,
  CreatePaymentInput,
  GatewayClient,
  PaymentAction,
  PaymentResult,
} from './types.js';

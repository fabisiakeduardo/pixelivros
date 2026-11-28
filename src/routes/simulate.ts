import express, { Router, type Request } from 'express';

import { config } from '../config.js';
import type { PaymentAction } from '../gateway/index.js';
import { simulatorRateLimit } from '../middleware/security.js';
import { PedidoNaoEncontradoError } from '../orders/service.js';
import {
  SimulacaoIndisponivelError,
  simulateOutcome,
} from '../simulator/service.js';

export const simulateRouter = Router();

const OUTCOMES = new Set<string>(['approve', 'decline', 'cancel']);

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function paramId(req: Request): string {
  const id = req.params.id;
  return typeof id === 'string' ? id : '';
}

// Dispara a simulação do desfecho da cobrança pendente (Task 8). Só existe
// com SIMULATOR_ENABLED=true — desabilitada, responde 404 como qualquer
// rota inexistente, sem vazar que o recurso existe. A transição de estado
// acontece no webhook real POSTado pelo serviço, não aqui.
simulateRouter.post(
  '/api/pedidos/:id/simulate',
  simulatorRateLimit,
  express.json(),
  async (req: Request, res, next) => {
    try {
      if (!config.simulatorEnabled) {
        res.status(404).json({ error: 'nao_encontrado' });
        return;
      }

      const orderId = paramId(req);
      if (!UUID_RE.test(orderId)) {
        res.status(404).json({ error: 'pedido_nao_encontrado' });
        return;
      }

      const outcome: unknown = (req.body as { outcome?: unknown })?.outcome;
      if (typeof outcome !== 'string' || !OUTCOMES.has(outcome)) {
        res.status(400).json({ error: 'outcome_invalido' });
        return;
      }

      await simulateOutcome(
        orderId,
        outcome as PaymentAction,
        `${config.publicBaseUrl}/webhooks/jf`,
      );
      res.json({ result: 'success' });
    } catch (err) {
      if (err instanceof PedidoNaoEncontradoError) {
        res.status(404).json({ error: 'pedido_nao_encontrado' });
        return;
      }
      if (err instanceof SimulacaoIndisponivelError) {
        res.status(409).json({ error: 'simulacao_indisponivel' });
        return;
      }
      next(err);
    }
  },
);

import { Router, type Request } from 'express';

import { config } from '../config.js';
import { webhookRateLimit } from '../middleware/security.js';
import {
  applyGatewayEvent,
  EventoInvalidoError,
  type GatewayEvent,
} from '../webhooks/handler.js';
import {
  parseSignatureHeader,
  verifySignature,
} from '../webhooks/signature.js';

export const webhooksRouter = Router();

function extrairEvento(raw: Buffer): GatewayEvent | null {
  let payload: unknown;
  try {
    payload = JSON.parse(raw.toString('utf8'));
  } catch {
    return null;
  }
  if (typeof payload !== 'object' || payload === null) {
    return null;
  }
  const evt = payload as Record<string, unknown>;
  if (
    typeof evt.event_id !== 'string' ||
    evt.event_id === '' ||
    typeof evt.payment_id !== 'string' ||
    evt.payment_id === '' ||
    typeof evt.status !== 'string' ||
    evt.status === ''
  ) {
    return null;
  }
  return {
    eventId: evt.event_id,
    paymentId: evt.payment_id,
    status: evt.status,
    raw: payload,
  };
}

// Receiver dos nossos webhooks assinados (o JF não tem webhooks reais; o
// simulador da Task 8 e integrações externas POSTam aqui). Autenticidade
// por HMAC — originCheck de formulário não se aplica: o emissor não é um
// browser.
webhooksRouter.post(
  '/webhooks/jf',
  webhookRateLimit,
  async (req: Request, res, next) => {
    try {
      const raw = req.body;
      // express.raw monta req.body como Buffer quando o Content-Type é
      // application/json; qualquer outra coisa é corpo malformado aqui.
      if (!Buffer.isBuffer(raw) || raw.length === 0) {
        res.status(400).json({ error: 'corpo_invalido' });
        return;
      }

      const assinatura = parseSignatureHeader(
        req.get('x-webhook-signature'),
      );
      if (!assinatura) {
        res.status(400).json({ error: 'assinatura_malformada' });
        return;
      }
      if (!verifySignature(raw, assinatura, config.webhookSecret)) {
        res.status(401).json({ error: 'assinatura_invalida' });
        return;
      }

      const evt = extrairEvento(raw);
      if (!evt) {
        res.status(400).json({ error: 'evento_malformado' });
        return;
      }

      // applied | duplicate | orphan | stale — todos significam que a
      // entrega foi recebida e não deve ser repetida pelo emissor.
      await applyGatewayEvent(evt);
      res.json({ result: 'success' });
    } catch (err) {
      if (err instanceof EventoInvalidoError) {
        res.status(400).json({ error: 'evento_invalido' });
        return;
      }
      next(err);
    }
  },
);

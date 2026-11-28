import { randomUUID } from 'node:crypto';

import { Router, type Request, type Response } from 'express';

import { config } from '../config.js';
import { query } from '../db/pool.js';
import { formatBRL } from '../lib/money.js';
import { checkoutSchema } from '../lib/schemas.js';
import { formRateLimit, originCheck } from '../middleware/security.js';
import {
  createOrder,
  getOrderForView,
  PedidoNaoEncontradoError,
  PedidoTerminalError,
  retryPayment,
  type Produto,
} from '../orders/service.js';
import { renderEbookPdf } from '../pdf/ebook.js';

export const checkoutRouter = Router();

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Express 5 tipa req.params.* como string | string[]; :id nunca é array.
function paramId(req: Request): string {
  const id = req.params.id;
  return typeof id === 'string' ? id : '';
}

const STATUS_LABEL: Record<string, string> = {
  pending_payment: 'Aguardando pagamento',
  approved: 'Pagamento aprovado',
  declined: 'Pagamento recusado',
  failed: 'Pagamento falhou',
  cancelled: 'Pedido cancelado',
};

async function produtoAtual(): Promise<Produto> {
  const { rows } = await query<Produto>(
    `SELECT id, title, description, price_cents
       FROM products
       ORDER BY created_at, id
       LIMIT 1`,
  );
  const produto = rows[0];
  if (!produto) {
    throw new Error('nenhum produto cadastrado');
  }
  return produto;
}

interface ValoresForm {
  name: string;
  email: string;
  cpf: string;
}

function renderCheckout(
  res: Response,
  produto: Produto,
  idempotencyKey: string,
  erros: string[] = [],
  valores: ValoresForm = { name: '', email: '', cpf: '' },
  status = 200,
): void {
  res.status(status).render('checkout', {
    produto,
    precoFormatado: formatBRL(produto.price_cents),
    idempotencyKey,
    erros,
    valores,
  });
}

checkoutRouter.get('/checkout', async (_req, res, next) => {
  try {
    const produto = await produtoAtual();
    renderCheckout(res, produto, randomUUID());
  } catch (err) {
    next(err);
  }
});

// POST de formulário: originCheck + rate limit ficam nas rotas, e não no
// app, para não afetar o router de webhooks (Task 7), que recebe POSTs do
// gateway sem Origin/Referer.
checkoutRouter.post(
  '/checkout',
  originCheck,
  formRateLimit,
  async (req, res, next) => {
    try {
      const produto = await produtoAtual();
      const parsed = checkoutSchema.safeParse(req.body);
      if (!parsed.success) {
        // Re-render com erro preserva a chave (se válida) para manter a
        // idempotência do envio corrigido; senão, gera uma nova.
        const chaveEnviada =
          typeof req.body?.idempotency_key === 'string' &&
          UUID_RE.test(req.body.idempotency_key)
            ? req.body.idempotency_key
            : randomUUID();
        const valores: ValoresForm = {
          name: typeof req.body?.name === 'string' ? req.body.name : '',
          email: typeof req.body?.email === 'string' ? req.body.email : '',
          cpf: typeof req.body?.cpf === 'string' ? req.body.cpf : '',
        };
        const erros = [
          ...new Set(parsed.error.issues.map((issue) => issue.message)),
        ];
        renderCheckout(res, produto, chaveEnviada, erros, valores, 422);
        return;
      }

      const { name, email, cpf, idempotency_key } = parsed.data;
      const { order } = await createOrder({
        name,
        email,
        cpf,
        idempotencyKey: idempotency_key,
      });
      res.redirect(303, `/pedido/${order.id}`);
    } catch (err) {
      next(err);
    }
  },
);

checkoutRouter.get('/pedido/:id', async (req, res, next) => {
  try {
    const orderId = paramId(req);
    const view = UUID_RE.test(orderId)
      ? await getOrderForView(orderId)
      : null;
    if (!view) {
      res.status(404).render('erro', {
        titulo: 'Pedido não encontrado',
        status: 404,
        mensagem: 'Não encontramos um pedido com este endereço.',
      });
      return;
    }

    const { order, product, latestAttempt } = view;
    const tentativaErro = latestAttempt?.status === 'error';
    const podeRetentar =
      order.status === 'declined' ||
      order.status === 'failed' ||
      (order.status === 'pending_payment' && tentativaErro);
    // Pix copia-e-cola só faz sentido enquanto há cobrança pendente.
    const pixCode =
      order.status === 'pending_payment' &&
      latestAttempt?.status === 'pending'
        ? latestAttempt.pix_code
        : null;

    res.render('pedido', {
      pedido: order,
      produto: product,
      ultimaTentativa: latestAttempt,
      precoFormatado: formatBRL(order.amount_cents),
      statusLabel: STATUS_LABEL[order.status] ?? order.status,
      pixCode,
      podeRetentar,
      // Botões do simulador de notificações (Task 8) — só em dev/staging.
      simulador: config.simulatorEnabled,
    });
  } catch (err) {
    next(err);
  }
});

// Consumido pelo polling da página do pedido (Task 8/9 também usam).
checkoutRouter.get('/api/pedidos/:id/status', async (req, res, next) => {
  try {
    const orderId = paramId(req);
    const view = UUID_RE.test(orderId)
      ? await getOrderForView(orderId)
      : null;
    if (!view) {
      res.status(404).json({ error: 'pedido_nao_encontrado' });
      return;
    }
    const { order, latestAttempt } = view;
    const body: Record<string, unknown> = {
      status: order.status,
      attemptStatus: latestAttempt?.status ?? null,
    };
    if (latestAttempt?.status === 'pending' && latestAttempt.pix_code) {
      body.pixCode = latestAttempt.pix_code;
    }
    res.json(body);
  } catch (err) {
    next(err);
  }
});

// Nome de arquivo fixo e ASCII-safe: o Content-Disposition não carrega
// dados do usuário, então não precisa de escaping RFC 5987.
const DOWNLOAD_FILENAME = 'guia-pratico-pix.pdf';

// Download do e-book: liberado só com pagamento aprovado. Demais status
// (pendente, recusado, falhou, cancelado) recebem página amigável de 403.
checkoutRouter.get('/pedido/:id/download', async (req, res, next) => {
  try {
    const orderId = paramId(req);
    const view = UUID_RE.test(orderId)
      ? await getOrderForView(orderId)
      : null;
    if (!view) {
      res.status(404).render('erro', {
        titulo: 'Pedido não encontrado',
        status: 404,
        mensagem: 'Não encontramos um pedido com este endereço.',
      });
      return;
    }
    if (view.order.status !== 'approved') {
      res.status(403).render('erro', {
        titulo: 'Download ainda não disponível',
        status: 403,
        mensagem:
          'O download fica disponível após a confirmação do pagamento.',
      });
      return;
    }

    const doc = renderEbookPdf({
      buyerName: view.order.customer_name,
      orderId: view.order.id,
      product: view.product,
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${DOWNLOAD_FILENAME}"`,
    );
    doc.on('error', next);
    doc.pipe(res);
    doc.end();
  } catch (err) {
    next(err);
  }
});

checkoutRouter.post(
  '/pedido/:id/retry',
  originCheck,
  formRateLimit,
  async (req, res, next) => {
    try {
      const orderId = paramId(req);
      if (!UUID_RE.test(orderId)) {
        res.status(404).render('erro', {
          titulo: 'Pedido não encontrado',
          status: 404,
          mensagem: 'Não encontramos um pedido com este endereço.',
        });
        return;
      }
      await retryPayment(orderId);
      res.redirect(303, `/pedido/${orderId}`);
    } catch (err) {
      if (err instanceof PedidoNaoEncontradoError) {
        res.status(404).render('erro', {
          titulo: 'Pedido não encontrado',
          status: 404,
          mensagem: 'Não encontramos um pedido com este endereço.',
        });
        return;
      }
      if (err instanceof PedidoTerminalError) {
        res.status(409).render('erro', {
          titulo: 'Pedido já finalizado',
          status: 409,
          mensagem:
            'Este pedido já foi aprovado ou cancelado e não aceita novas tentativas.',
        });
        return;
      }
      next(err);
    }
  },
);

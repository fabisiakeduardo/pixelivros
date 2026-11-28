import { Router } from 'express';

import { query } from '../db/pool.js';
import { formatBRL } from '../lib/money.js';
import { formRateLimit, originCheck } from '../middleware/security.js';

interface Produto {
  id: string;
  title: string;
  description: string;
  price_cents: number;
}

export const pagesRouter = Router();

// Healthcheck usado no smoke do compose: não passa por rate limit nem
// originCheck.
pagesRouter.get('/healthz', (_req, res) => {
  res.status(200).type('text/plain').send('ok');
});

pagesRouter.get('/', async (_req, res, next) => {
  try {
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
    res.render('index', {
      titulo: produto.title,
      produto,
      precoFormatado: formatBRL(produto.price_cents),
    });
  } catch (err) {
    next(err);
  }
});

// Rotas de formulário: originCheck e rate limit ficam aqui, e não no app,
// para não afetar o router de webhooks (Task 7), que recebe POSTs do
// gateway sem Origin/Referer.
pagesRouter.post('/checkout', originCheck, formRateLimit, (_req, res) => {
  // Placeholder: o handler real (cria pedido + chama o gateway) é a Task 6.
  res.status(501).render('erro', {
    titulo: 'Em breve',
    status: 501,
    mensagem: 'O checkout ainda está sendo preparado.',
  });
});

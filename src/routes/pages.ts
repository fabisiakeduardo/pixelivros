import { Router } from 'express';

import { query } from '../db/pool.js';
import { formatBRL } from '../lib/money.js';
import { formRateLimit } from '../middleware/security.js';
import type { Produto } from '../orders/service.js';
import { orderStatusLabel } from '../orders/statusMap.js';

interface PedidoRow {
  id: string;
  status: string;
  amount_cents: number;
  created_at: Date;
  product_title: string;
}

const formatadorData = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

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
      res.status(503).render('erro', {
        titulo: 'Produto indisponível',
        status: 503,
        mensagem:
          'A loja está sem produto cadastrado no momento. Tente de novo mais tarde.',
      });
      return;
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

// Consulta simples por e-mail: sem senha nem sessão; o link de cada
// pedido já é um UUID não adivinhável, então o e-mail funciona como
// "chave" de consulta. O texto da página deixa isso explícito. O rate
// limit é o mesmo dos formulários: enumeração de e-mails é raspagem de
// baixo custo e o limite a encarece sem afetar uso normal.
pagesRouter.get('/meus-pedidos', formRateLimit, async (req, res, next) => {
  try {
    const email =
      typeof req.query.email === 'string'
        ? req.query.email.trim().toLowerCase()
        : '';
    const consultado = email !== '';
    let pedidos: {
      id: string;
      status: string;
      statusLabel: string;
      titulo: string;
      dataFormatada: string;
      precoFormatado: string;
    }[] = [];

    if (consultado) {
      const { rows } = await query<PedidoRow>(
        `SELECT o.id, o.status, o.amount_cents, o.created_at,
                p.title AS product_title
           FROM orders o
           JOIN products p ON p.id = o.product_id
          WHERE o.customer_email = $1
          ORDER BY o.created_at DESC
          LIMIT 50`,
        [email],
      );
      pedidos = rows.map((row) => ({
        id: row.id,
        status: row.status,
        statusLabel: orderStatusLabel(row.status),
        titulo: row.product_title,
        dataFormatada: formatadorData.format(row.created_at),
        precoFormatado: formatBRL(row.amount_cents),
      }));
    }

    res.render('meus-pedidos', { email, consultado, pedidos });
  } catch (err) {
    next(err);
  }
});

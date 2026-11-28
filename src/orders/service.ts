import { randomUUID } from 'node:crypto';

import { query, withTx } from '../db/pool.js';
import { gateway, GatewayError } from '../gateway/index.js';
import { toGatewayAmount } from '../lib/money.js';
import {
  mapAttemptStatus,
  mapOrderStatus,
  type AttemptStatus,
  type OrderStatus,
} from './statusMap.js';

export interface Produto {
  id: string;
  title: string;
  description: string;
  price_cents: number;
}

export interface Order {
  id: string;
  product_id: string;
  customer_name: string;
  customer_email: string;
  customer_cpf: string;
  amount_cents: number;
  status: OrderStatus;
  idempotency_key: string;
  created_at: Date;
  updated_at: Date;
}

export interface PaymentAttempt {
  id: string;
  order_id: string;
  attempt_no: number;
  gateway_payment_id: string | null;
  status: AttemptStatus;
  pix_code: string | null;
  refuse_reason: string | null;
  raw_response: unknown;
  created_at: Date;
  updated_at: Date;
}

export interface OrderView {
  order: Order;
  product: Produto;
  /** Tentativas em ordem decrescente de attempt_no. */
  attempts: PaymentAttempt[];
  latestAttempt: PaymentAttempt | null;
}

export interface CreateOrderInput {
  name: string;
  email: string;
  /** CPF com ou sem máscara — normalizado para dígitos antes de persistir. */
  cpf: string;
  idempotencyKey: string;
}

export interface CreateOrderResult {
  order: Order;
  attempt: PaymentAttempt | null;
  /** true quando a idempotency_key já existia (clique duplo / F5). */
  reused: boolean;
}

export class PedidoNaoEncontradoError extends Error {
  constructor(orderId: string) {
    super(`pedido não encontrado: ${orderId}`);
    this.name = 'PedidoNaoEncontradoError';
  }
}

export class PedidoTerminalError extends Error {
  constructor(orderId: string, status: string) {
    super(`pedido ${orderId} já está finalizado (${status})`);
    this.name = 'PedidoTerminalError';
  }
}

async function findOrder(orderId: string): Promise<Order | null> {
  const { rows } = await query<Order>(
    'SELECT * FROM orders WHERE id = $1',
    [orderId],
  );
  return rows[0] ?? null;
}

async function findOrderByKey(idempotencyKey: string): Promise<Order> {
  const { rows } = await query<Order>(
    'SELECT * FROM orders WHERE idempotency_key = $1',
    [idempotencyKey],
  );
  const order = rows[0];
  if (!order) {
    // ON CONFLICT DO NOTHING não retornou linha, logo o pedido tem que
    // existir: se sumiu entre as duas queries, algo está muito errado.
    throw new Error('pedido com idempotency_key existente não encontrado');
  }
  return order;
}

async function findUltimaTentativa(
  orderId: string,
): Promise<PaymentAttempt | null> {
  const { rows } = await query<PaymentAttempt>(
    `SELECT * FROM payment_attempts
      WHERE order_id = $1
      ORDER BY attempt_no DESC
      LIMIT 1`,
    [orderId],
  );
  return rows[0] ?? null;
}

async function findProduto(): Promise<Produto> {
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

async function findProdutoById(productId: string): Promise<Produto> {
  const { rows } = await query<Produto>(
    'SELECT id, title, description, price_cents FROM products WHERE id = $1',
    [productId],
  );
  const produto = rows[0];
  if (!produto) {
    throw new Error(`produto do pedido não encontrado: ${productId}`);
  }
  return produto;
}

// Guarda otimista: nunca rebaixa um pedido já aprovado ou cancelado —
// um evento atrasado do gateway pode chegar a qualquer momento.
async function atualizarStatusPedido(
  orderId: string,
  status: OrderStatus,
): Promise<void> {
  await query(
    `UPDATE orders
        SET status = $2, updated_at = now()
      WHERE id = $1
        AND status NOT IN ('approved', 'cancelled')`,
    [orderId, status],
  );
}

// Reserva a próxima tentativa dentro de uma transação com lock na linha
// do pedido: o check de status e a alocação do attempt_no são atômicos.
// Sem isso, um webhook de aprovação (ou um retry concorrente) poderia
// passar entre a leitura do status e a gravação da tentativa — a
// reserva via INSERT já fixa o attempt_no sob UNIQUE(order_id,
// attempt_no). O FOR UPDATE também faz o UPDATE do webhook esperar o
// commit, estreitando a janela até a chamada ao gateway.
async function reservarTentativa(orderId: string): Promise<PaymentAttempt> {
  return withTx(async (client) => {
    const { rows } = await client.query<Order>(
      'SELECT * FROM orders WHERE id = $1 FOR UPDATE',
      [orderId],
    );
    const pedido = rows[0];
    if (!pedido) {
      throw new PedidoNaoEncontradoError(orderId);
    }
    if (pedido.status === 'approved' || pedido.status === 'cancelled') {
      throw new PedidoTerminalError(orderId, pedido.status);
    }
    const { rows: num } = await client.query<{ proximo: number }>(
      `SELECT COALESCE(MAX(attempt_no), 0) + 1 AS proximo
         FROM payment_attempts
        WHERE order_id = $1`,
      [orderId],
    );
    const { rows: tentativa } = await client.query<PaymentAttempt>(
      `INSERT INTO payment_attempts (id, order_id, attempt_no, status)
       VALUES ($1, $2, $3, 'pending')
       RETURNING *`,
      [randomUUID(), orderId, num[0].proximo],
    );
    return tentativa[0];
  });
}

/**
 * Cria a cobrança no gateway e grava a tentativa. A chamada ao gateway fica
 * fora de transação de banco (rede + lock não combinam). Falha → attempt
 * `error` e pedido segue `pending_payment` (o retry cobre o caso).
 */
async function cobrar(
  pedido: Order,
  produto: Produto,
  cpfDigits: string,
): Promise<PaymentAttempt> {
  const reservada = await reservarTentativa(pedido.id);
  try {
    const payment = await gateway.createPayment({
      amountReais: toGatewayAmount(pedido.amount_cents),
      reference: pedido.id,
      method: 'pix',
      description: `${produto.title} — pedido ${pedido.id}`,
      metadata: { orderId: pedido.id, customerCpf: cpfDigits },
    });
    const { rows } = await query<PaymentAttempt>(
      `UPDATE payment_attempts
          SET gateway_payment_id = $2, status = $3, pix_code = $4,
              raw_response = $5, updated_at = now()
        WHERE id = $1
        RETURNING *`,
      [
        reservada.id,
        payment.id,
        mapAttemptStatus(payment.status),
        payment.pixCode ?? null,
        JSON.stringify(payment.raw),
      ],
    );
    await atualizarStatusPedido(pedido.id, mapOrderStatus(payment.status));
    return rows[0];
  } catch (err) {
    const code = err instanceof GatewayError ? err.code : 'unexpected_error';
    const { rows } = await query<PaymentAttempt>(
      `UPDATE payment_attempts
          SET status = 'error', refuse_reason = $2, raw_response = $3,
              updated_at = now()
        WHERE id = $1
        RETURNING *`,
      [
        reservada.id,
        code,
        JSON.stringify({
          error: code,
          ...(err instanceof GatewayError && err.httpStatus !== undefined
            ? { httpStatus: err.httpStatus }
            : {}),
          message: err instanceof Error ? err.message : String(err),
        }),
      ],
    );
    await atualizarStatusPedido(pedido.id, 'pending_payment');
    return rows[0];
  }
}

/**
 * Insere o pedido com `ON CONFLICT (idempotency_key) DO NOTHING`: repetição
 * (duplo clique, F5) devolve o pedido existente com a última tentativa,
 * sem nova chamada ao gateway.
 */
export async function createOrder(
  input: CreateOrderInput,
): Promise<CreateOrderResult> {
  const produto = await findProduto();
  const cpfDigits = input.cpf.replace(/\D/g, '');

  const inserted = await withTx(async (client) => {
    const { rows } = await client.query<Order>(
      `INSERT INTO orders
         (id, product_id, customer_name, customer_email, customer_cpf,
          amount_cents, status, idempotency_key)
       VALUES ($1, $2, $3, $4, $5, $6, 'pending_payment', $7)
       ON CONFLICT (idempotency_key) DO NOTHING
       RETURNING *`,
      [
        randomUUID(),
        produto.id,
        input.name,
        input.email.toLowerCase(),
        cpfDigits,
        produto.price_cents,
        input.idempotencyKey,
      ],
    );
    return rows[0] ?? null;
  });

  if (inserted === null) {
    const order = await findOrderByKey(input.idempotencyKey);
    const attempt = await findUltimaTentativa(order.id);
    return { order, attempt, reused: true };
  }

  const attempt = await cobrar(inserted, produto, cpfDigits);
  // Recarrega: o status do pedido pode ter sido atualizado pelo mapeamento.
  const order = (await findOrder(inserted.id)) ?? inserted;
  return { order, attempt, reused: false };
}

/**
 * Nova tentativa de pagamento no mesmo pedido (novo attempt_no, nova
 * cobrança, novo pix_code). Recusa em pedido já finalizado.
 */
export async function retryPayment(
  orderId: string,
): Promise<{ attempt: PaymentAttempt }> {
  const pedido = await findOrder(orderId);
  if (!pedido) {
    throw new PedidoNaoEncontradoError(orderId);
  }
  if (pedido.status === 'approved' || pedido.status === 'cancelled') {
    throw new PedidoTerminalError(orderId, pedido.status);
  }
  const produto = await findProdutoById(pedido.product_id);
  const attempt = await cobrar(pedido, produto, pedido.customer_cpf);
  return { attempt };
}

export async function getOrderForView(
  orderId: string,
): Promise<OrderView | null> {
  const order = await findOrder(orderId);
  if (!order) {
    return null;
  }
  const product = await findProdutoById(order.product_id);
  const { rows: attempts } = await query<PaymentAttempt>(
    `SELECT * FROM payment_attempts
      WHERE order_id = $1
      ORDER BY attempt_no DESC`,
    [orderId],
  );
  return { order, product, attempts, latestAttempt: attempts[0] ?? null };
}

// Vocabulário de status do domínio, espelhando os CHECKs das tabelas.
// Status do gateway (JF): pending | approved | declined | failed | cancelled.
export type OrderStatus =
  | 'pending_payment'
  | 'approved'
  | 'declined'
  | 'failed'
  | 'cancelled';

export type AttemptStatus =
  | 'pending'
  | 'approved'
  | 'declined'
  | 'failed'
  | 'cancelled'
  | 'error';

const ORDER_STATUS_BY_GATEWAY: Record<string, OrderStatus> = {
  pending: 'pending_payment',
  approved: 'approved',
  declined: 'declined',
  failed: 'failed',
  cancelled: 'cancelled',
};

const ATTEMPT_STATUS_BY_GATEWAY: Record<string, AttemptStatus> = {
  pending: 'pending',
  approved: 'approved',
  declined: 'declined',
  failed: 'failed',
  cancelled: 'cancelled',
};

// Rótulos amigáveis exibidos nas páginas (pedido, meus pedidos).
export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = {
  pending_payment: 'Aguardando pagamento',
  approved: 'Pagamento aprovado',
  declined: 'Pagamento recusado',
  failed: 'Pagamento falhou',
  cancelled: 'Pedido cancelado',
};

export function orderStatusLabel(status: string): string {
  return ORDER_STATUS_LABEL[status as OrderStatus] ?? status;
}

// Rótulos das tentativas de cobrança (linha do tempo da página do pedido).
// 'pending' e 'error' são vocabulário da tentativa, não do pedido.
export const ATTEMPT_STATUS_LABEL: Record<AttemptStatus, string> = {
  pending: 'Aguardando pagamento',
  approved: 'Pagamento aprovado',
  declined: 'Pagamento recusado',
  failed: 'Pagamento falhou',
  cancelled: 'Cobrança cancelada',
  error: 'Erro ao gerar a cobrança',
};

export function attemptStatusLabel(status: string): string {
  return ATTEMPT_STATUS_LABEL[status as AttemptStatus] ?? status;
}

// Status desconhecido vindo do gateway cai no conservador "ainda não pago":
// nunca promovemos nem rebaixamos um pedido por algo que não entendemos.
export function mapOrderStatus(gatewayStatus: string): OrderStatus {
  return ORDER_STATUS_BY_GATEWAY[gatewayStatus] ?? 'pending_payment';
}

export function mapAttemptStatus(gatewayStatus: string): AttemptStatus {
  return ATTEMPT_STATUS_BY_GATEWAY[gatewayStatus] ?? 'pending';
}

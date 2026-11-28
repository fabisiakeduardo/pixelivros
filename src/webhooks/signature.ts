import { createHmac, timingSafeEqual } from 'node:crypto';

// Formato do header de assinatura das nossas notificações de webhook:
//   X-Webhook-Signature: t=<unix>,v1=<hex>
// `v1` é o HMAC-SHA256 dos bytes crus do corpo, com WEBHOOK_SECRET; `t`
// marca quando o evento foi assinado e limita replays antigos.
export interface SignatureHeader {
  t: number;
  v1: string;
}

const V1_HEX_RE = /^[0-9a-f]+$/i;

/**
 * Extrai `{ t, v1 }` de `X-Webhook-Signature: t=<unix>,v1=<hex>`.
 * Retorna null para qualquer formato fora do esperado — o chamador
 * decide entre 400 (malformado) e 401 (assinatura incorreta).
 */
export function parseSignatureHeader(
  header: string | undefined | null,
): SignatureHeader | null {
  if (!header) {
    return null;
  }

  let t: number | null = null;
  let v1: string | null = null;
  for (const parte of header.split(',')) {
    const eq = parte.indexOf('=');
    if (eq === -1) {
      continue;
    }
    const chave = parte.slice(0, eq).trim();
    const valor = parte.slice(eq + 1).trim();
    if (chave === 't' && t === null) {
      const parsed = Number(valor);
      t = Number.isFinite(parsed) ? parsed : NaN;
    } else if (chave === 'v1' && v1 === null) {
      v1 = valor;
    }
  }

  if (t === null || !Number.isFinite(t) || v1 === null || !V1_HEX_RE.test(v1)) {
    return null;
  }
  return { t, v1 };
}

/**
 * Hex do HMAC-SHA256 do corpo cru com o segredo. O simulador (Task 8)
 * usa esta função para montar o `v1` do header.
 */
export function signPayload(rawBody: Buffer | string, secret: string): string {
  return createHmac('sha256', secret).update(rawBody).digest('hex');
}

/**
 * Verifica a assinatura: timestamp dentro da tolerância (±300s por
 * padrão) e `v1` igual ao HMAC do corpo, em tempo constante. Aceita o
 * header cru ou já parseado; qualquer falha retorna false.
 */
export function verifySignature(
  rawBody: Buffer,
  header: SignatureHeader | string | undefined | null,
  secret: string,
  toleranceSec = 300,
): boolean {
  const parsed =
    typeof header === 'string' || header === undefined || header === null
      ? parseSignatureHeader(header)
      : header;
  if (!parsed) {
    return false;
  }

  const agora = Date.now() / 1000;
  if (Math.abs(agora - parsed.t) > toleranceSec) {
    return false;
  }

  const esperado = Buffer.from(signPayload(rawBody, secret), 'hex');
  const recebido = Buffer.from(parsed.v1, 'hex');
  if (esperado.length !== recebido.length) {
    return false;
  }
  return timingSafeEqual(esperado, recebido);
}

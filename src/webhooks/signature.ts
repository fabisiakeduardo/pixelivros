import { createHmac, timingSafeEqual } from 'node:crypto';

// Formato do header de assinatura das nossas notificações de webhook:
//   X-Webhook-Signature: t=<unix>,v1=<hex>
// `v1` é o HMAC-SHA256 de `${t}.${corpo cru}` com WEBHOOK_SECRET — o mesmo
// esquema do Stripe. Como o timestamp entra no MAC, reescrevê-lo invalida a
// assinatura: a janela de ±300s contra replays antigos não é contornável.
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

// `t.` é prefixado ao corpo dentro do MAC — o timestamp assinado é
// autenticado junto com o payload.
function hmacV1(t: number, rawBody: Buffer | string, secret: string): string {
  return createHmac('sha256', secret)
    .update(`${t}.`)
    .update(rawBody)
    .digest('hex');
}

/**
 * Monta o header `t=<unix>,v1=<hex>` completo para o corpo cru, pronto
 * para o campo `X-Webhook-Signature`. `t` opcional existe para testes;
 * emissores reais usam o instante atual. O simulador (Task 8) assina o
 * evento por aqui antes de POSTar no endpoint de webhook.
 */
export function signPayload(
  rawBody: Buffer | string,
  secret: string,
  t: number = Math.floor(Date.now() / 1000),
): string {
  return `t=${t},v1=${hmacV1(t, rawBody, secret)}`;
}

/**
 * Verifica a assinatura: timestamp dentro da tolerância (±300s por
 * padrão) e `v1` igual ao HMAC de `${t}.${corpo}`, em tempo constante. Aceita o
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

  const esperado = Buffer.from(hmacV1(parsed.t, rawBody, secret), 'hex');
  const recebido = Buffer.from(parsed.v1, 'hex');
  if (esperado.length !== recebido.length) {
    return false;
  }
  return timingSafeEqual(esperado, recebido);
}

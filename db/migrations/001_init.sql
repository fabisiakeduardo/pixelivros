-- Schema inicial: produto único, pedidos, tentativas de pagamento e
-- eventos de webhook. UUIDs são gerados pela aplicação
-- (crypto.randomUUID()), nunca pelo banco.

CREATE TABLE products (
  id          uuid PRIMARY KEY,
  title       text NOT NULL,
  description text NOT NULL DEFAULT '',
  price_cents integer NOT NULL CHECK (price_cents > 0),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE orders (
  id              uuid PRIMARY KEY,
  product_id      uuid NOT NULL REFERENCES products (id),
  customer_name   text NOT NULL,
  customer_email  text NOT NULL,
  customer_cpf    text NOT NULL,
  amount_cents    integer NOT NULL CHECK (amount_cents > 0),
  status          text NOT NULL DEFAULT 'pending_payment'
                  CHECK (status IN ('pending_payment', 'approved',
                                    'declined', 'failed', 'cancelled')),
  idempotency_key uuid NOT NULL UNIQUE,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE payment_attempts (
  id                 uuid PRIMARY KEY,
  order_id           uuid NOT NULL REFERENCES orders (id),
  attempt_no         integer NOT NULL CHECK (attempt_no > 0),
  gateway_payment_id text UNIQUE,
  status             text NOT NULL DEFAULT 'pending'
                     CHECK (status IN ('pending', 'approved', 'declined',
                                       'failed', 'cancelled', 'error')),
  pix_code           text,
  refuse_reason      text,
  raw_response       jsonb,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (order_id, attempt_no)
);

CREATE TABLE webhook_events (
  id           bigserial PRIMARY KEY,
  dedupe_key   text NOT NULL UNIQUE,
  payload      jsonb NOT NULL,
  signature_ok boolean NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- E-book único vendido pela loja (R$ 19,90). Id fixo para o seed ser
-- seguro de reaplicar.
INSERT INTO products (id, title, description, price_cents)
VALUES (
  '1f5cbba8-296b-44cd-9ee4-767e19f6d7b8',
  'Guia Prático de Pagamentos Pix',
  'E-book em PDF com o passo a passo para implementar e operar cobranças via Pix.',
  1990
)
ON CONFLICT (id) DO NOTHING;

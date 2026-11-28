# Rotas internas

Todas as rotas servidas pela aplicação. Páginas respondem HTML (EJS);
endpoints `/api/*` e `/webhooks/*` respondem JSON.

Middlewares por rota:

- `originCheck` — exige `Origin`/`Referer` do mesmo host (anti-CSRF de
  formulário); ausente → `403` (página de erro);
- `formRateLimit` — 20 req/min por IP, resposta HTML `429`;
- `webhookRateLimit` — 60 req/min por IP, resposta JSON `429`;
- `simulatorRateLimit` — 30 req/min por IP, resposta JSON `429`.

## Páginas e formulários

### `GET /`

Vitrine do produto único. Lê o primeiro produto de `products`.

- `200` — página com título, descrição e preço formatado;
- `500` — se não houver produto cadastrado.

### `GET /checkout`

Formulário de compra (nome, e-mail, CPF) com `idempotency_key` (UUID)
nova a cada render.

- `200` — formulário.

### `POST /checkout`

Middlewares: `originCheck`, `formRateLimit`.
Corpo: `application/x-www-form-urlencoded` com `name`, `email`, `cpf`,
`idempotency_key`.

- `303` → `/pedido/:id` — pedido criado (ou reutilizado, se a
  `idempotency_key` já existia) e cobrança Pix registrada;
- `422` — formulário re-renderizado com a lista de erros de validação e
  os valores preenchidos preservados;
- `403` — origem ausente/externa; `429` — limite excedido.

### `GET /pedido/:id`

Página do pedido (`:id` é UUID v4 — funciona como capacidade: quem tem o
link, acessa). Mostra status, Pix copia-e-cola enquanto há cobrança
pendente, botão de download quando aprovado, retentativa quando aplicável
e os botões do simulador (se `SIMULATOR_ENABLED`).

- `200` — página;
- `404` — id inválido ou pedido inexistente (não distingue os dois casos).

### `POST /pedido/:id/retry`

Middlewares: `originCheck`, `formRateLimit`.

Gera uma nova tentativa de cobrança no mesmo pedido (novo `attempt_no`,
nova cobrança no gateway, novo `pix_code`).

- `303` → `/pedido/:id`;
- `404` — pedido inexistente;
- `409` — pedido já finalizado (`approved`/`cancelled`) não aceita
  novas tentativas;
- `403`/`429` — conforme middlewares.

### `GET /pedido/:id/download`

E-book em PDF gerado na hora (PDFKit), licenciado com o nome do comprador
e o id do pedido.

- `200` — `Content-Type: application/pdf`,
  `Content-Disposition: attachment; filename="guia-pratico-pix.pdf"`;
- `403` — pedido ainda não aprovado (página amigável);
- `404` — pedido inexistente.

### `GET /meus-pedidos?email=`

Middleware: `formRateLimit` (a consulta por e-mail é ponto de enumeração
barato — o limite a encarece).

Histórico do comprador por e-mail (sem senha — ver `decisions.md`). Sem
`?email`, só o formulário; com `?email=x@y.com`, lista até 50 pedidos
mais recentes desse e-mail.

- `200` — página;
- `429` — limite excedido.

## Endpoints JSON

### `GET /api/pedidos/:id/status`

Usado pelo polling da página do pedido (a cada ~3 s enquanto não-terminal).

- `200` — `{ "status": <status do pedido>, "attemptStatus": <status da
  última tentativa | null>, "pixCode"?: <string> }` (`pixCode` presente só
  com tentativa pendente);
- `404` — `{ "error": "pedido_nao_encontrado" }`.

### `POST /api/pedidos/:id/simulate`

Middleware: `simulatorRateLimit`. Só existe com `SIMULATOR_ENABLED=true`
— desabilitado responde `404` como rota inexistente.
Corpo: `application/json` com `{ "outcome": "approve" | "decline" | "cancel" }`.

Executa a ação **de verdade** no gateway configurado (mock ou live) sobre
a cobrança pendente e em seguida POSTa um evento assinado no próprio
`/webhooks/jf` — a transição de estado acontece pelo pipeline real de
webhook, não por escrita direta no banco.

- `200` — `{ "result": "success" }` (webhook já aplicado);
- `400` — `{ "error": "outcome_invalido" }`;
- `404` — simulador desabilitado ou pedido inexistente;
- `409` — `{ "error": "simulacao_indisponivel" }` (tentativa atual não
  está `pending`);
- `429` — limite excedido.

### `POST /webhooks/jf`

Middleware: `webhookRateLimit`. Recebe o corpo **cru** (`express.raw`)
para que o HMAC cubra os bytes exatos.

Headers:

```
Content-Type: application/json
X-Webhook-Signature: t=<unix>,v1=<hex64>
```

`v1` = HMAC-SHA256 de `"<t>.<corpo cru>"` com `WEBHOOK_SECRET`. O
timestamp `t` precisa estar a ±300 s do relógio do servidor e entra no
MAC, então alterá-lo invalida a assinatura.

Corpo (JSON): `event_id` (string), `payment_id` (string), `status`
(`pending | approved | declined | failed | cancelled`), demais campos
livres — o payload integral é persistido em `webhook_events`.

- `200` — `{ "result": "success" }` para `applied`, `duplicate`
  (dedupe por `payment_id:status`), `orphan` (payment desconhecido,
  gravado para auditoria) e `stale` (evento após estado terminal — no-op);
- `400` — `corpo_invalido` | `assinatura_malformada` |
  `evento_malformado` | `evento_invalido`;
- `401` — `assinatura_invalida` (HMAC incorreto ou `t` fora da janela);
- `429` — limite excedido.

Exemplo (gera assinatura e envia):

```bash
SECRET="sua-webhook-secret"
BODY='{"event_id":"evt-1","payment_id":"payments_abc","status":"approved"}'
T=$(date +%s)
V1=$(printf '%s.%s' "$T" "$BODY" | openssl dgst -sha256 -hmac "$SECRET" -hex | awk '{print $2}')
curl -X POST http://localhost:3000/webhooks/jf \
  -H "content-type: application/json" \
  -H "X-Webhook-Signature: t=$T,v1=$V1" \
  --data "$BODY"
```

### `GET /healthz`

Liveness para o healthcheck do compose. Sem rate limit nem `originCheck`.

- `200` — `ok` (text/plain).

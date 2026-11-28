# Pixelivros

Loja de produto digital único (um e-book em PDF) com checkout Pix. O
comprador preenche nome, e-mail e CPF, recebe um código Pix copia-e-cola e,
após a confirmação do pagamento por webhook, baixa o e-book licenciado em
seu nome.

**Objetivo:** demonstrar uma integração completa de pagamentos, criação
de cobrança, confirmação assíncrona, idempotência, retentativa e entrega
do produto digital, em uma aplicação pequena, porém pronta para rodar.

**Tecnologias:** Node.js 22 · TypeScript (ESM, strict) · Express 5 · EJS ·
PostgreSQL 16 · PDFKit · Docker Compose · `node:test` + `tsx`.

## Execução local

### Com Docker Compose (recomendado)

Pré-requisito: Docker com o plugin Compose (v2+).

```bash
docker compose up --build
```

Sem nenhuma configuração a loja sobe em `http://localhost:3000` já com o
Postgres, as migrations aplicadas e o gateway em modo **mock** (respostas
simuladas localmente, nenhum pagamento real nem chamada externa).

Para apontar ao gateway de staging real, copie `.env.example` para `.env`,
preencha `JF_GATEWAY_TOKEN` e `WEBHOOK_SECRET`, ajuste `GATEWAY_MODE=live`
e suba o compose de novo. O `.env` é o caminho documentado: o compose o
lê automaticamente via `env_file`, e só por ele o `JF_GATEWAY_TOKEN`
chega ao container, exportar a variável no shell não basta.

### Sem Docker (Node + Postgres no host)

Pré-requisitos: Node.js ≥ 22 e um Postgres acessível.

```bash
cp .env.example .env       # ajuste DATABASE_URL e WEBHOOK_SECRET
npm ci
npm run dev                # desenvolvimento (tsx watch)
# ou
npm run build && npm start # build + produção
```

`DATABASE_URL` deve apontar para o seu Postgres (ex.:
`postgres://pixelivros:pixelivros@localhost:5432/pixelivros`). As
migrations rodam automaticamente na subida do processo.

## Variáveis de ambiente

Espelham `.env.example`:

| Variável | Obrigatória | Default | Descrição |
|---|---|---|---|
| `PORT` | não | `3000` | Porta HTTP do servidor |
| `DATABASE_URL` | não¹ | `postgres://pixelivros:pixelivros@localhost:5432/pixelivros` | Conexão com o PostgreSQL (no compose o host é `db`) |
| `JF_GATEWAY_TOKEN` | só em `live` | — | Token bearer do gateway Juntos Se Faz (staging) |
| `JF_GATEWAY_BASE_URL` | não | `https://www.juntosefaz.com.br/gateway/api/v1` | URL base da API do gateway |
| `GATEWAY_MODE` | não | `mock` | `live` = gateway real · `mock` = respostas simuladas localmente |
| `WEBHOOK_SECRET` | **sim**² | — | Segredo para assinar/verificar as notificações de webhook |
| `PUBLIC_BASE_URL` | não | `http://localhost:3000` | URL pública da loja (callbacks e destino do webhook simulado) |
| `SIMULATOR_ENABLED` | não | `true` em `mock`, `false` em `live` | Habilita o simulador local de notificações |

¹ Tem um default de desenvolvimento; em produção deve ser definida
explicitamente.

² Exigida pela aplicação, mas o compose preenche com o default de
desenvolvimento `segredo-local-do-compose` quando nem `.env` nem shell a
definem, suficiente para a demo local; defina um valor próprio para
qualquer uso real.

## Gateway de pagamento: Juntos Se Faz (staging)

A integração usa a API de **staging do Juntos Se Faz**
(`juntosefaz.com.br/gateway`). Dois pontos importantes sobre ela:

- **A API é simulada e não tem persistência.** `POST /payments` devolve o
  status que pedimos (enviamos `status: "pending"`) e
  `POST /payments/:id/approve|decline|cancel` faz a transição. O
  `pix_code` retornado é `SIMULATED_PIX_NOT_PAYABLE_...`, nenhum Pix real
  pode ser pago.
- **O gateway não emite webhooks de verdade.** Como não há persistência
  nem notificações saindo do gateway, **o nosso PostgreSQL é a fonte da
  verdade** e nós mesmos construímos as duas peças que faltam:
  - um **receiver de webhook assinado** (`POST /webhooks/jf`), com
    HMAC-SHA256 sobre `t.body`, janela de ±300 s e deduplicação por
    `payment_id:status`, o mesmo formato usado por gateways reais;
  - um **simulador dentro da app** (`POST /api/pedidos/:id/simulate`) que
    executa a ação de verdade no gateway e depois POSTa um webhook real e
    assinado no nosso próprio endpoint, ou seja, a transição de estado
    percorre exatamente o pipeline de produção (verificação de assinatura,
    dedupe, aplicação do evento), sem atalhos nem escrita direta no banco.

### Modos de operação

- `GATEWAY_MODE=mock` **(default, zero-config)**: um cliente em memória
  reproduz o contrato e o formato de resposta da API JF, a demo inteira
  funciona sem token e sem rede externa.
- `GATEWAY_MODE=live`: chama a API de staging de verdade. Exige
  `JF_GATEWAY_TOKEN`, obtido em `juntosefaz.com.br/gateway/conta`, a
  ativação custa R$ 3,90 via Pix. **O token é um segredo: nunca o commite**
  (`.env` está no `.gitignore`).

Uma observação honesta sobre o modo `live`: a ação no gateway (approve/
decline/cancel) é real, mas a transição do pedido depende do POST do
webhook logo em seguida. Se esse POST falhar, gateway e pedido divergem;
no mock o estado se autocorrige porque `performAction` é idempotente, mas
em live a divergência persistiria até um novo evento.

## Como testar a demo (2 pedidos)

Com a loja no ar (mock ou live):

1. **Pedido A, aprovação direta.**
   Abra `http://localhost:3000`, clique em comprar, preencha o formulário
   (o CPF precisa ser válido, ex. `529.982.247-25`) e envie. Na página do
   pedido aparece o Pix copia-e-cola. Clique em **"Simular aprovação"**:
   a página recarrega já aprovada e o botão **"Baixar e-book (PDF)"** fica
   disponível.
2. **Pedido B, recusa, retentativa e aprovação.**
   Faça uma segunda compra e clique em **"Simular recusa"**. O pedido fica
   como recusado e o botão **"Tentar novamente"** aparece, ele gera uma
   nova cobrança no mesmo pedido (nova tentativa, sem duplicar a compra).
   Clique novamente em **"Simular aprovação"** e baixe o PDF.
3. O histórico dos dois pedidos aparece em
   `http://localhost:3000/meus-pedidos` consultando pelo e-mail usado.

### Testando o webhook na mão (curl)

O endpoint `/webhooks/jf` aceita eventos assinados. Exemplo que gera a
assinatura e POSTa um evento:

```bash
SECRET="sua-webhook-secret"
BODY='{"event_id":"evt-demo-1","payment_id":"payments_abc123","status":"approved","occurred_at":"2026-11-28T14:00:00Z"}'
T=$(date +%s)
V1=$(printf '%s.%s' "$T" "$BODY" | openssl dgst -sha256 -hmac "$SECRET" -hex | awk '{print $2}')

curl -X POST http://localhost:3000/webhooks/jf \
  -H "content-type: application/json" \
  -H "X-Webhook-Signature: t=$T,v1=$V1" \
  --data "$BODY"
# → {"result":"success"}
```

`payment_id` desconhecido é registrado como órfão e também responde
`success`; reenviar o mesmo evento é deduplicado (`duplicate`); evento que
chega depois do estado terminal vira `stale`, todos respondem 200 para o
emissor não reenviar.

## Principais funcionalidades

- **Checkout com validação**, nome, e-mail e CPF válidos no servidor
  (dígitos verificadores), além da validação nativa do formulário;
- **Idempotência de compra**, `idempotency_key` (UUID) por envio do
  formulário: duplo clique ou F5 devolvem o mesmo pedido, sem cobrança
  duplicada;
- **Acompanhamento em tempo real**, a página do pedido faz polling de
  `/api/pedidos/:id/status` e atualiza sozinha quando o webhook muda o
  estado;
- **Retentativa de pagamento**, nova tentativa de cobrança no mesmo
  pedido após recusa/falha, preservando o histórico;
- **Histórico por e-mail**, `/meus-pedidos` lista os pedidos do
  comprador sem senha (ver "Segurança");
- **Download licenciado**, PDF do e-book gerado na hora com nome do
  comprador e id do pedido, liberado somente após aprovação;
- **Webhook HMAC robusto**, verificação de assinatura, janela de
  tolerância, deduplicação, tratamento de eventos órfãos e atrasados;
- **Simulador do gateway**, executa a ação real no gateway e dispara a
  notificação pelo pipeline real de webhook.

## Testes

```bash
npm test
```

Os testes de integração precisam de um Postgres acessível via
`DATABASE_URL` (o serviço `db` do compose atende). O `npm test` roda os
arquivos em série (`--test-concurrency=1`) porque eles compartilham o
mesmo banco e a suíte de migrations faz `DROP SCHEMA`; em paralelo um
arquivo derrubaria o schema debaixo do outro. A suíte cobre
validação de CPF, schema do checkout, criação/idempotência de pedidos,
transições de estado, dedupe/órfaos/stale do webhook, assinatura HMAC,
simulador, download do PDF e migrations. Dentro do compose dá para rodar
na imagem de build (com o `db` no ar via `docker compose up -d db`):

```bash
docker build --target build -t pixelivros-dev .
docker run --rm --network pixelivros_default \
  -e DATABASE_URL=postgres://pixelivros:pixelivros@db:5432/pixelivros \
  -e WEBHOOK_SECRET=teste \
  pixelivros-dev npm test
```

## Segurança

- **Segredos só por variável de ambiente**, `WEBHOOK_SECRET`,
  `JF_GATEWAY_TOKEN` e `DATABASE_URL` nunca entram no código; `.env` está
  no `.gitignore`;
- **SQL sempre parametrizado**, todas as queries usam `$1, $2...` do
  `pg`; nada de concatenação;
- **Headers HTTP**, helmet com CSP restrita (`img-src` só `'self'` e
  `data:`), `nosniff`, sem `x-powered-by`;
- **Rate limiting**, limites separados para formulários (20/min),
  webhook (60/min) e simulador (30/min); a consulta de `/meus-pedidos`
  compartilha o limite de formulários;
- **Webhook autenticado**, HMAC-SHA256 sobre `t.body` com janela de
  ±300 s (estilo Stripe) e comparação em tempo constante;
- **Anti-CSRF de formulário**, POSTs de página exigem `Origin`/`Referer`
  do mesmo host; o webhook é autenticado por assinatura;
- **URLs de pedido como capacidade**, `/pedido/:id` usa UUID v4 não
  adivinhável; quem tem o link, acessa. Por isso `/meus-pedidos` (busca
  por e-mail) é rate-limited e os pedidos expõem só o necessário;
- **CPF**, persistido como somente dígitos (sem máscara) e enviado ao
  gateway em `metadata`; não aparece em nenhuma página nem no PDF.

## Link da aplicação hospedada

**<https://app-production-bc17d4a8.up.railway.app>**, deploy no Railway
(PostgreSQL + app no mesmo projeto, `GATEWAY_MODE=live` com o simulador
habilitado para demonstração).

## Documentação adicional

- [`docs/api.md`](docs/api.md), rotas internas, parâmetros e respostas;
- [`docs/decisions.md`](docs/decisions.md), decisões de arquitetura e
  trade-offs.

## Uso de IA

Desenvolvi este projeto com apoio de assistentes de IA via linha de
comando, usados como ferramenta de pair programming ao longo de todo o
trabalho. O desenho do sistema e cada decisão de produto e arquitetura
foram minhas:

- defini o escopo (loja de produto único com Pix), escolhi o gateway
  (Juntos Se Faz), modelei o pedido com histórico de tentativas de
  pagamento, o esquema do banco e a estratégia de webhook próprio com
  assinatura HMAC e simulador;
- usei a IA de forma meticulosa para me auxiliar na criação do código:
  acelerar boilerplate (Dockerfile, compose, views EJS, CSS), explorar
  casos de teste e servir de segunda opinião em edge cases como
  concorrência na reserva de tentativas, ordenação de eventos de
  webhook e formato da assinatura;
- revisei todo o código produzido: trabalhei com PRs, li cada diff
  antes de aprovar o merge, rodei a suíte de testes e validei os fluxos
  de ponta a ponta (checkout, webhook, retry e download) em ambiente
  real antes de aceitar qualquer mudança;
- textos da interface, mensagens de erro, README e documentação
  passaram pela mesma revisão.

Resumindo: a IA entrou como apoio na escrita e na revisão; o trabalho
de decidir o que construir, como construir e de validar o resultado
final foi meu.

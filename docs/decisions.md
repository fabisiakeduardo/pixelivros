# Decisões de arquitetura

## Gateway: Juntos Se Faz em vez de Pagsmile

Escolhi o Juntos Se Faz (staging) porque o ambiente é self-service: a
conta se ativa com um Pix de R$ 3,90 e o token sai na hora, sem análise
de merchant nem onboarding comercial — o Pagsmile exige aprovação de
conta de lojista antes de liberar credenciais, o que trava o fluxo de um
exercício de integração. Além disso, a API de staging do JF foi feita
para esse tipo de exercício: é simulada, previsível e documenta o
contrato de `payments` que o desafio espera.

## Webhook próprio + simulador

A API de staging do JF não persiste pagamentos e **não emite webhooks** —
`POST /payments` devolve o status pedido e as ações
(`approve/decline/cancel`) transicionam o objeto, mas ninguém avisa a
loja. Em produção, a confirmação de pagamento viria por webhook do
gateway; aqui, para exercitar o pipeline real, construí as duas pontas:

- `POST /webhooks/jf` — receiver com autenticação HMAC, dedupe e
  idempotência, igual ao que receberia eventos de um gateway real;
- `POST /api/pedidos/:id/simulate` — executa a ação de verdade no gateway
  e depois dispara um evento assinado de verdade para o nosso endpoint.

Nada de flag no banco nem bypass: a transição de estado sempre passa por
verificação de assinatura → dedupe → `applyGatewayEvent`. Se amanhã o JF
emitir webhooks reais, o receiver já está pronto e o simulador vira
ferramenta de dev.

**Risco residual aceito (modo live):** a ação no gateway é real, mas a
confirmação do pedido depende do POST do webhook logo depois. Se esse
POST falhar, gateway e pedido divergem — no mock o estado se
autocorrige porque `performAction` é idempotente e basta reenviar o
outcome; em live a divergência persistiria até um novo evento, e uma
reconciliação por polling (`GET /payments/:id`) seria o complemento
natural.

## UUID como capacidade nas URLs de pedido

`/pedido/:id` usa UUID v4 gerado pela aplicação. O link é o comprovante
de posse: quem tem a URL acompanha o pedido e baixa o e-book. Não há
login/sessão — adequado a uma loja de produto único onde a "conta" do
comprador é o próprio recibo. O trade-off é que o link precisa ser
guardado (a página do pedido diz isso explicitamente) e nunca indexado.

## Consulta por e-mail sem senha (`/meus-pedidos`)

O histórico usa o e-mail como chave de consulta — simples e sem fricção,
coerente com o modelo de posse-do-link. O risco aceito é a enumeração:
qualquer um pode listar pedidos de um e-mail conhecido. Mitigações: rate
limit de formulário (20 req/min por IP) na rota, a listagem expõe apenas
título/data/valor/status (nunca CPF nem dados pessoais além do que o
próprio comprador já sabe), e cada pedido continua protegido pelo UUID —
a lista mostra links, não conteúdo. Em produção o caminho seria magic
link por e-mail; para o escopo da demo, o modelo sem senha é honesto e
está sinalizado na própria página.

## `GATEWAY_MODE=mock` como default

`docker compose up` precisa funcionar zero-config para a avaliação: sem
token, sem rede externa, sem custo. O mock implementa o mesmo contrato da
API JF (ids `payments_<hex>`, `pix_code` `SIMULATED_PIX_NOT_PAYABLE_...`,
`environment: "staging"`, ações idempotentes sobre ids desconhecidos)
então o fluxo de demo — incluindo o pipeline real de webhook — roda
inteiro local. `live` é um flag de env, não um caminho de código
diferente.

## Chamada ao gateway fora da transação de banco

Uma transação aberta segurando lock enquanto espera uma chamada HTTP de
até 10 s é receita para pool esgotado e lock contention. O fluxo separa
as fases: `reservarTentativa` abre uma transação curta só para alocar a
tentativa (`status: pending`), commita, e só então chama o gateway. Se a
chamada falhar, a tentativa é marcada `error` e o pedido segue
`pending_payment` — o retry cobre o caso sem estado intermediário preso
em transação.

## `reservarTentativa` com `SELECT ... FOR UPDATE`

O check "pedido não finalizado" e a alocação do próximo `attempt_no`
precisam ser atômicos, senão um webhook de aprovação (ou dois cliques de
retry) podem passar entre a leitura do status e o INSERT da tentativa —
gerando cobrança em pedido aprovado ou `attempt_no` duplicado. O
`FOR UPDATE` na linha do pedido serializa reserva de tentativa e aplicação
de webhook: quem chega depois espera o commit e vê o estado final. O
`UNIQUE(order_id, attempt_no)` é a rede de segurança caso a lógica mude.

## Assinatura do webhook sobre `t.body`

Segui o esquema do Stripe: `X-Webhook-Signature: t=<unix>,v1=<hex>` onde
`v1 = HMAC-SHA256("<t>.<corpo cru>", WEBHOOK_SECRET)`. O timestamp entra
**dentro** do MAC — assinar só o corpo deixaria o `t` adulterável e a
janela de ±300 s contra replay seria contornável. Corpo cru (Buffer via
`express.raw` montado antes de qualquer parser) garante que o MAC cubra
os bytes exatos enviados; `timingSafeEqual` na comparação.

## Rate limits sem `trust proxy`

A app é exposta diretamente (o compose publica a porta 3000, sem proxy
reverso na entrega), então `trust proxy` fica desligado: a chave de todos
os limiters é o IP real da conexão e um `X-Forwarded-For` forjado não
permite escapar do limite. Como um middlebox ainda pode injetar o header,
desliguei a validação do express-rate-limit
(`validate: { xForwardedForHeader: false }`) que transformaria XFF
presente sem `trust proxy` em erro 500. Se a loja for para trás de um
proxy, o caminho é `app.set('trust proxy', 1)` — mas aí é configuração
consciente de deploy, não default escondido.

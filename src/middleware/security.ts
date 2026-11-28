import type { NextFunction, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';

// Headers de segurança. A CSP permite `img-src data:` porque o QR Code do
// Pix é renderizado como imagem base64 inline (Task 6).
export const securityHeaders = helmet({
  contentSecurityPolicy: {
    directives: {
      ...helmet.contentSecurityPolicy.getDefaultDirectives(),
      'img-src': ["'self'", 'data:'],
    },
  },
});

// Proteção contra CSRF em POSTs de formulário: exige Origin (ou Referer,
// como fallback) apontando para o mesmo host da requisição.
//
// Aplicar SOMENTE nas rotas de formulário (routes/pages.ts). Não usar nas
// rotas de webhook (Task 7): o gateway envia POSTs sem Origin/Referer e
// a autenticidade lá é validada por assinatura.
export function originCheck(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const fonte = req.get('origin') ?? req.get('referer');
  let hostFonte: string | null = null;
  if (fonte) {
    try {
      hostFonte = new URL(fonte).host;
    } catch {
      hostFonte = null;
    }
  }

  if (hostFonte !== null && hostFonte === req.get('host')) {
    next();
    return;
  }

  res.status(403).render('erro', {
    titulo: 'Acesso negado',
    status: 403,
    mensagem: 'Requisição rejeitada: origem ausente ou diferente do site.',
  });
}

// A app é exposta diretamente (compose publica a porta 3000, sem proxy
// reverso documentado), então `trust proxy` fica desligado e a chave dos
// limiters é sempre o IP real da conexão — nunca um X-Forwarded-For que o
// cliente possa forjar para escapar do limite. Como um middlebox no caminho
// ainda pode injetar XFF, desligamos a validação do express-rate-limit que
// transformaria esse header inesperado em erro 500.
const rateLimitValidations = {
  xForwardedForHeader: false,
};

// Limite do endpoint de webhook: o emissor legítimo envia poucos
// eventos por pagamento; 60/min é folgado e barateia abuso. Resposta em
// JSON (rota de API, não formulário) e sem originCheck.
export const webhookRateLimit = rateLimit({
  windowMs: 60_000,
  limit: 60,
  validate: rateLimitValidations,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (_req, res) => {
    res.status(429).json({ error: 'muitas_requisicoes' });
  },
});

// Limite do endpoint do simulador (Task 8): acionar uma ação no gateway é
// operação manual de dev — cliques repetidos são raros. 30/min é folgado
// e contém abuso caso o simulador fique habilitado fora de dev.
export const simulatorRateLimit = rateLimit({
  windowMs: 60_000,
  limit: 30,
  validate: rateLimitValidations,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (_req, res) => {
    res.status(429).json({ error: 'muitas_requisicoes' });
  },
});

// Limite básico para POSTs de formulário, contra abuso/força bruta.
export const formRateLimit = rateLimit({
  windowMs: 60_000,
  limit: 20,
  validate: rateLimitValidations,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (_req, res) => {
    res.status(429).render('erro', {
      titulo: 'Muitas tentativas',
      status: 429,
      mensagem:
        'Você fez muitas tentativas em pouco tempo. Aguarde um instante e tente novamente.',
    });
  },
});

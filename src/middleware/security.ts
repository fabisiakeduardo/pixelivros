import type { NextFunction, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';

// Headers de segurança. A CSP permite `img-src data:` para imagens inline
// em base64 (ex.: QR code caso o gateway retorne uma imagem).
export const securityHeaders = helmet({
  contentSecurityPolicy: {
    directives: {
      ...helmet.contentSecurityPolicy.getDefaultDirectives(),
      'img-src': ["'self'", 'data:'],
    },
  },
});

// Proteção contra CSRF em POSTs de formulário. A app não usa cookies nem
// sessão, então o risco de um POST forjado por outro site é baixo — o
// check existe como camada extra: rejeita somente sinais EXPLÍCITOS de
// cross-origin (`Sec-Fetch-Site: cross-site`, ou Origin/Referer de outro
// host). Ausência de cabeçalhos — ou `Origin: null`, que navegadores com
// privacidade reforçada (Tor, Firefox com resistFingerprinting, Brave)
// enviam em requisições legítimas — deixa passar.
//
// Aplicar SOMENTE nas rotas de formulário (routes/pages.ts). Não usar nas
// rotas de webhook: o gateway envia POSTs sem Origin/Referer e a
// autenticidade lá é validada por assinatura.
export function originCheck(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const negar = (): void => {
    res.status(403).render('erro', {
      titulo: 'Acesso negado',
      status: 403,
      mensagem: 'Requisição rejeitada: origem diferente do site.',
    });
  };

  const fetchSite = req.get('sec-fetch-site');
  if (fetchSite === 'cross-site') {
    negar();
    return;
  }

  const fonte = req.get('origin') ?? req.get('referer');
  if (fonte === undefined) {
    next();
    return;
  }

  let hostFonte: string | null = null;
  try {
    hostFonte = new URL(fonte).host;
  } catch {
    hostFonte = null; // ex.: `Origin: null` — origem opaca, sem sinal útil
  }

  if (hostFonte === null || hostFonte === req.get('host')) {
    next();
    return;
  }

  negar();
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

// Limite do endpoint do simulador: acionar uma ação no gateway é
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

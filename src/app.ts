import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import express, { type Express } from 'express';

import { errorHandler, notFoundHandler } from './middleware/errors.js';
import { securityHeaders } from './middleware/security.js';
import { checkoutRouter } from './routes/checkout.js';
import { pagesRouter } from './routes/pages.js';
import { simulateRouter } from './routes/simulate.js';
import { webhooksRouter } from './routes/webhooks.js';

// `src/` em dev (tsx) e `dist/` no build: views/ e public/ ficam ao lado
// do código compilado. A Task 11 cuida de copiá-los para dist/.
const BASE_DIR = fileURLToPath(new URL('.', import.meta.url));

export function createApp(): Express {
  const app = express();

  app.disable('x-powered-by');
  app.set('views', join(BASE_DIR, 'views'));
  app.set('view engine', 'ejs');

  app.use(securityHeaders);
  // O corpo do webhook precisa chegar cru (Buffer) à verificação HMAC —
  // qualquer parser que o reescreva invalidaria a assinatura. Por isso
  // o express.raw é montado ANTES do urlencoded e só neste prefixo.
  app.use('/webhooks', express.raw({ type: 'application/json' }));
  app.use(express.urlencoded({ extended: false }));
  app.use(
    express.static(join(BASE_DIR, 'public'), {
      index: false,
      maxAge: '1h',
    }),
  );

  app.use(pagesRouter);
  app.use(checkoutRouter);
  app.use(simulateRouter);
  app.use(webhooksRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

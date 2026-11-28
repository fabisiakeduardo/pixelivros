import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import express, { type Express } from 'express';

import { errorHandler, notFoundHandler } from './middleware/errors.js';
import { securityHeaders } from './middleware/security.js';
import { checkoutRouter } from './routes/checkout.js';
import { pagesRouter } from './routes/pages.js';

// `src/` em dev (tsx) e `dist/` no build: views/ e public/ ficam ao lado
// do código compilado. A Task 11 cuida de copiá-los para dist/.
const BASE_DIR = fileURLToPath(new URL('.', import.meta.url));

export function createApp(): Express {
  const app = express();

  app.disable('x-powered-by');
  app.set('views', join(BASE_DIR, 'views'));
  app.set('view engine', 'ejs');

  app.use(securityHeaders);
  app.use(express.urlencoded({ extended: false }));
  app.use(
    express.static(join(BASE_DIR, 'public'), {
      index: false,
      maxAge: '1h',
    }),
  );

  app.use(pagesRouter);
  app.use(checkoutRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

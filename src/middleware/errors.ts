import type { NextFunction, Request, Response } from 'express';

export function notFoundHandler(_req: Request, res: Response): void {
  res.status(404).render('erro', {
    titulo: 'Página não encontrada',
    status: 404,
    mensagem: 'O endereço acessado não existe ou foi movido.',
  });
}

function statusDoErro(err: unknown): number {
  if (typeof err !== 'object' || err === null || !('status' in err)) {
    return 500;
  }
  const status = (err as { status: unknown }).status;
  if (typeof status !== 'number' || status < 400 || status > 599) {
    return 500;
  }
  return status;
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  next: NextFunction,
): void {
  // Se a resposta já começou, delega ao handler padrão do Express.
  if (res.headersSent) {
    next(err);
    return;
  }

  const status = statusDoErro(err);
  if (status >= 500) {
    console.error('[erro interno]', err);
  }

  res.status(status).render('erro', {
    titulo: status >= 500 ? 'Erro interno' : 'Requisição inválida',
    status,
    mensagem:
      status >= 500
        ? 'Ocorreu um erro inesperado. Tente novamente em instantes.'
        : 'Não foi possível processar a requisição.',
  });
}

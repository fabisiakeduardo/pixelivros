import type { Request } from 'express';

export const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// `:id` de rota vem como string|string[] dependendo do parser; só o
// primeiro caso interessa aqui.
export function paramId(req: Request): string {
  const id = req.params.id;
  return typeof id === 'string' ? id : '';
}

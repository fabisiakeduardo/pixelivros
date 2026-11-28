import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { pool, withTx } from './pool.js';

// `src/db/migrate.ts` (tsx) e `dist/db/migrate.js` (build) ficam sempre a
// dois níveis da raiz do repo, onde está `db/migrations/`.
const MIGRATIONS_DIR = fileURLToPath(
  new URL('../../db/migrations', import.meta.url),
);

// Aplica os arquivos `NNN_*.sql` ainda não registrados em
// `schema_migrations`, em ordem alfabética. Retorna as versões aplicadas
// nesta execução; idempotente — retorna [] quando não há nada pendente.
export async function runMigrations(): Promise<string[]> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version    text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);

  const { rows } = await pool.query<{ version: string }>(
    'SELECT version FROM schema_migrations',
  );
  const aplicadas = new Set(rows.map((r) => r.version));

  const arquivos = (await readdir(MIGRATIONS_DIR))
    .filter((nome) => nome.endsWith('.sql'))
    .sort();

  const executadas: string[] = [];
  for (const arquivo of arquivos) {
    const version = arquivo.replace(/\.sql$/, '');
    if (aplicadas.has(version)) continue;

    const sql = await readFile(join(MIGRATIONS_DIR, arquivo), 'utf8');
    await withTx(async (client) => {
      await client.query(sql);
      await client.query(
        'INSERT INTO schema_migrations (version) VALUES ($1)',
        [version],
      );
    });
    executadas.push(version);
  }

  return executadas;
}

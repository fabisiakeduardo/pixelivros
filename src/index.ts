import { createApp } from './app.js';
import { config } from './config.js';
import { runMigrations } from './db/migrate.js';
import { closePool } from './db/pool.js';

const aplicadas = await runMigrations();
if (aplicadas.length > 0) {
  console.log(`migrations aplicadas: ${aplicadas.join(', ')}`);
}

const server = createApp().listen(config.port, () => {
  console.log(`pixelivros ouvindo em http://localhost:${config.port}`);
});

function desligar(sinal: string): void {
  console.log(`${sinal} recebido, encerrando...`);
  // Fecha as conexões keep-alive ociosas para o server.close() não
  // ficar pendurado esperando clientes parados.
  server.closeIdleConnections();
  server.close(() => {
    void closePool().then(() => process.exit(0));
  });
}

process.on('SIGINT', () => desligar('SIGINT'));
process.on('SIGTERM', () => desligar('SIGTERM'));

// Variáveis mínimas de ambiente para os testes.
// Importar antes de qualquer módulo de src/ — o singleton `config` é
// avaliado no import e exige WEBHOOK_SECRET definida.
process.env.WEBHOOK_SECRET ??= 'segredo-de-teste';

// Testes de banco usam o Postgres do docker-compose (serviço `db`).
// Sobrescrever via env para apontar a outra porta/instância.
process.env.DATABASE_URL ??=
  'postgres://pixelivros:pixelivros@localhost:5432/pixelivros';

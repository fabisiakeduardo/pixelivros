// Variáveis mínimas de ambiente para os testes.
// Importar antes de qualquer módulo de src/ — o singleton `config` é
// avaliado no import e exige WEBHOOK_SECRET definida.
process.env.WEBHOOK_SECRET ??= 'segredo-de-teste';

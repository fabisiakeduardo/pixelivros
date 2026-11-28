const brlFormatter = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
});

// pt-BR pode usar espaço não separável (U+00A0/U+202F) entre o símbolo e o
// valor dependendo da versão de ICU; normalizamos para espaço comum.
export function formatBRL(cents: number): string {
  return brlFormatter.format(cents / 100).replace(/[\u00A0\u202F]/g, ' ');
}

export function toGatewayAmount(cents: number): number {
  return cents / 100;
}

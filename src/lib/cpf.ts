const CPF_LENGTH = 11;

function onlyDigits(input: string): string {
  return input.replace(/\D/g, '');
}

function allSameDigit(digits: string): boolean {
  return /^(\d)\1{10}$/.test(digits);
}

// Peso decrescente: o primeiro dígito verificador usa pesos 10..2 sobre os
// 9 primeiros dígitos; o segundo usa pesos 11..2 sobre os 10 primeiros.
function checkDigit(digits: string, length: number): number {
  let sum = 0;
  for (let i = 0; i < length; i += 1) {
    sum += Number(digits[i]) * (length + 1 - i);
  }
  const rest = sum % 11;
  return rest < 2 ? 0 : 11 - rest;
}

export function isValidCpf(input: string): boolean {
  const digits = onlyDigits(input);

  if (digits.length !== CPF_LENGTH) return false;
  if (allSameDigit(digits)) return false;

  const d1 = checkDigit(digits, 9);
  const d2 = checkDigit(digits, 10);

  return digits[9] === String(d1) && digits[10] === String(d2);
}

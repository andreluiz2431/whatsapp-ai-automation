/**
 * Utilitários de validação e formatação oficial de CNPJ (Receita Federal — dígitos verificadores mod-11).
 */

export function normalizeCnpj(raw: string | null | undefined): string {
  return String(raw || '').replace(/\D/g, '');
}

export function formatCnpj(raw: string | null | undefined): string {
  const digits = normalizeCnpj(raw);
  if (digits.length !== 14) return digits;
  return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12, 14)}`;
}

export function isValidCnpj(raw: string | null | undefined): boolean {
  const digits = normalizeCnpj(raw);
  if (digits.length !== 14) return false;
  // Rejeita sequências repetidas inválidas (00000000000000 .. 99999999999999)
  if (/^(\d)\1{13}$/.test(digits)) return false;

  const calcCheckDigit = (base: string, weights: number[]): number => {
    let sum = 0;
    for (let i = 0; i < weights.length; i++) {
      sum += Number(base[i]) * weights[i];
    }
    const rem = sum % 11;
    return rem < 2 ? 0 : 11 - rem;
  };

  const d1 = calcCheckDigit(
    digits.slice(0, 12),
    [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
  );
  if (d1 !== Number(digits[12])) return false;

  const d2 = calcCheckDigit(
    digits.slice(0, 13),
    [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
  );
  return d2 === Number(digits[13]);
}

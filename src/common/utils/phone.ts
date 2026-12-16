/** Normalise un numéro sénégalais vers +221XXXXXXXXX */
export function normalizePhone(input: string) {
  const digits = (input || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('221') && digits.length >= 12) return `+${digits.slice(0, 12)}`;
  if (digits.startsWith('0') && digits.length === 10) return `+221${digits.slice(1)}`;
  if (digits.length === 9) return `+221${digits}`;
  return `+${digits}`;
}

export function phoneEmail(phone: string) {
  const digits = normalizePhone(phone).replace(/\D/g, '');
  return `${digits}@users.bargnymeca.sn`;
}

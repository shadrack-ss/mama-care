/**
 * How a phone number is saved. A Ugandan mobile (07xx, 7xx, 256 7xx, +256 7xx, with any spaces, dashes or brackets)
 * is saved as `+256XXXXXXXXX`, so the same person is always the same string: sign-in, duplicate checks and texts
 * all compare the same form. Anything else (a landline, a number from abroad) is saved as typed, trimmed.
 */
export function normalizePhone(raw: string): string {
  const typed = raw.trim();
  const digits = typed.replace(/[\s\-().]/g, '');
  const m = /^(?:\+?256|0)?(7\d{8})$/.exec(digits);
  return m ? `+256${m[1]}` : typed;
}

/** The last 9 digits: what two spellings of one number share. Used to find who a code or a duplicate belongs to. */
export const phoneKey = (raw: string): string => raw.replace(/\D/g, '').slice(-9);

/** "+256 770 001 010" for screens. Other numbers come back as saved. */
export function formatPhone(saved: string): string {
  const m = /^\+256(\d{3})(\d{3})(\d{3})$/.exec(saved);
  return m ? `+256 ${m[1]} ${m[2]} ${m[3]}` : saved;
}

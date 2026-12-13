/**
 * Words that must never appear in an SMS or push body (MSG-11, CLAUDE.md rule 3): no conditions, results or risk.
 * One list, used by the server before anything is sent and by the screen while someone types.
 */
export const SMS_BLOCKED = /\b(anaemi|anemi|haemoglobin|hemoglobin|\bhb\b|pressure|pre-?eclampsia|eclampsia|sickle|hiv|syphilis|positive|risk|high-risk|flag|diagnos|bleed|haemorrhage|stillbirth)/i;

/** The word that stops a text from being sent, or null. */
export function findBlockedSmsWord(text: string): string | null {
  const m = SMS_BLOCKED.exec(text);
  return m ? text.slice(m.index).split(/[\s.,;:!?]/)[0]! : null;
}

/** One text to many mothers. Short, so it is one SMS. */
export const BROADCAST_MAX = 140;
/** Texts to everyone, per facility per day. */
export const BROADCASTS_PER_DAY = 3;

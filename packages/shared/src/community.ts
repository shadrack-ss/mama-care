/**
 * Community rules shared by the API and the web mock, so a draft is judged the same way on the phone and on the server.
 * Nothing here is clinical advice. Danger-sign wording is PROVISIONAL (CLAUDE.md rule 7) and only ever adds a banner:
 * it never blocks a post (rule 5). Contact details ARE blocked, because a post is public to every mother and clinician.
 */
export const COMMUNITY_LIMITS = {
  titleMin: 3,
  titleMax: 120,
  postMax: 2000,
  replyMax: 1000,
  /** Posts plus replies one person may write per hour. */
  perHour: 20,
  /** Distinct reports that fold a post or reply until a staff member decides. */
  collapseAt: 3,
  pageSize: 20,
} as const;

/** A mother's public name in the community. Never derived from her name, phone or ID. */
export const HANDLE_RE = /^Mama-\d{4}$/;

export interface DangerSign { code: string; label: string; pattern: RegExp }

export const DANGER_SIGNS: readonly DangerSign[] = [
  { code: 'HEAVY_BLEEDING', label: 'Heavy bleeding', pattern: /\b(heavy|heavily|too much|a lot of|lots of|soaking)\b.{0,30}\bbleed|\bbleed\w*\b.{0,30}\b(heavy|heavily|a lot|too much|badly|clots?|won'?t stop|soak)/i },
  { code: 'SEVERE_HEADACHE', label: 'Severe headache', pattern: /\b(severe|terrible|worst|splitting|really bad|very bad)\b.{0,15}\bheadache|headache\b.{0,30}\b(won'?t go|not going|severe|terrible|unbearable)/i },
  { code: 'BLURRED_VISION', label: 'Blurred vision or flashing lights', pattern: /\bblurr?(y|ed|ing)\b.{0,15}\b(vision|eyes|sight)|\b(vision|sight)\b.{0,15}\bblurr|\bflashing (lights|spots)|can'?t see (well|properly|clearly)/i },
  { code: 'REDUCED_MOVEMENT', label: 'Baby moving less or not at all', pattern: /\b(baby|she|he)\b.{0,25}\b(not moving|stopped moving|isn'?t moving|moving (much )?less|hasn'?t moved)|\b(no|reduced|less|stopped)\b.{0,10}\b(baby )?(movement|kicks?|kicking)\b|not felt.{0,25}(baby|move|kick)/i },
  { code: 'FITS', label: 'Fits or seizure', pattern: /\b(fits|seizures?|convuls\w+)\b|\bhad a fit\b/i },
  { code: 'WATERS', label: 'Waters broke or leaking', pattern: /\bwaters?\b.{0,12}\b(broke|broken|leaking|gone)\b|\bleaking (fluid|water)/i },
  { code: 'FEVER', label: 'High fever', pattern: /\b(high|very high) (fever|temperature)\b|\bfever\b.{0,25}\b(chills|shiver\w*)|burning up/i },
  { code: 'BREATHING', label: 'Hard to breathe or chest pain', pattern: /\b(can'?t|cannot|struggl\w+ to|hard to|difficult\w* (to )?)\s*breathe?\b|\bshort(ness)? of breath\b|\bchest pain\b/i },
  { code: 'SWELLING', label: 'Swollen face or hands', pattern: /\bswell\w*\b.{0,15}\b(face|hands?)\b|\bswollen (face|hands?)\b/i },
];

/** Codes of every danger sign the text mentions. Empty means none noticed; it does not mean safe. */
export function detectDangerSigns(text: string): string[] {
  return DANGER_SIGNS.filter((d) => d.pattern.test(text)).map((d) => d.code);
}

export const DANGER_BANNER = 'If this is happening to you now, go to your nearest clinic or call the clinic now. Do not wait for replies here.';

export type ContactKind = 'PHONE' | 'EMAIL' | 'LINK' | 'ID';

/** The first thing in the text that could identify or reach a person, or null. Posts are public: no phone, email, link or ID. */
export function findContactDetails(text: string): ContactKind | null {
  if (/[\w.+-]+@[\w-]+\.[\w.-]+/.test(text)) return 'EMAIL';
  if (/\b(https?:\/\/|www\.)\S+/i.test(text)) return 'LINK';
  if (/\bMC-[0-9A-Z]{4}-[0-9A-Z]{4}\b/i.test(text) || /\bC[MF][0-9A-Z]{12}\b/i.test(text)) return 'ID';
  for (const run of text.match(/\+?\d[\d\s().-]{7,}\d/g) ?? []) if (run.replace(/\D/g, '').length >= 9) return 'PHONE';
  return null;
}

export const CONTACT_MESSAGE: Record<ContactKind, string> = {
  PHONE: 'Please take out the phone number. Posts here are public.',
  EMAIL: 'Please take out the email address. Posts here are public.',
  LINK: 'Please take out the web link. Posts here are public.',
  ID: 'Please take out the ID number. Posts here are public.',
};

/** Why a person reports a post or reply. */
export const REPORT_REASONS = ['SPAM', 'MEDICAL_ADVICE', 'PERSONAL_INFO', 'ABUSE', 'OTHER'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

/** How a clinician appears: "Nurse Prossy", "Dr. Okello". First name only; the badge comes from the server-side role. */
export function staffDisplayName(kind: 'NURSING' | 'CLINICAL' | 'ADMIN', name: string): string {
  const first = name.replace(/\(.*?\)/g, '').replace(/^(dr\.?|nurse|sr\.?)\s+/i, '').trim().split(/\s+/)[0] || name;
  return kind === 'CLINICAL' ? `Dr. ${first}` : kind === 'NURSING' ? `Nurse ${first}` : first;
}

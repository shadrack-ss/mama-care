import { observationCodeWire, QUALITATIVE_RESULTS, SENSITIVE_CODES, type ObservationCode, type ResultWire } from '@mama-care/shared';
import type { MotherWire, Prisma } from './types';

/** Everything needed to render one mother as `motherWire`, loaded in one query. */
export const motherInclude = {
  nextOfKin: { orderBy: { clientTime: 'asc' } },
  episodes: {
    orderBy: { serverReceivedAt: 'desc' },
    take: 1,
    include: {
      contacts: { include: { observations: { where: { supersededBy: null } } } },
      riskFlags: { where: { status: { in: ['OPEN', 'ACKNOWLEDGED'] } }, orderBy: { raisedAt: 'asc' } },
      delivery: true,
    },
  },
} satisfies Prisma.MotherInclude;

export type MotherRow = Prisma.MotherGetPayload<{ include: typeof motherInclude }>;
export type EpisodeRow = MotherRow['episodes'][number];
type ObservationRow = EpisodeRow['contacts'][number]['observations'][number];

const TZ = 'Africa/Kampala';

/** YYYY-MM-DD in Kampala time: "today" for due and overdue. */
export function kampalaDate(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

export const isoDate = (d: Date) => d.toISOString().slice(0, 10);

export function ageYears(m: { dateOfBirth: Date | null; estimatedAge: number | null }, now = new Date()): number {
  if (m.dateOfBirth) return Math.floor((now.getTime() - m.dateOfBirth.getTime()) / (365.25 * 864e5));
  return m.estimatedAge ?? 0;
}

export function allObservations(ep: EpisodeRow | undefined): ObservationRow[] {
  return (ep?.contacts ?? []).flatMap((c) => c.observations);
}

/** Newest row for a code; a recorded result beats a later pending or not-performed row (same rule as the risk engine). */
export function latestObservation(obs: ObservationRow[], code: string): ObservationRow | undefined {
  const rows = obs.filter((o) => o.code === code).sort((a, b) => a.clientTime.getTime() - b.clientTime.getTime());
  const recorded = rows.filter((r) => r.resultStatus === 'RECORDED');
  return recorded.length ? recorded[recorded.length - 1] : rows[rows.length - 1];
}

const num = (v: string | null | undefined) => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));

/** One stored observation as the contract's resultWire: numeric codes carry value, qualitative ones qualitative. */
export function toResultWire(o: ObservationRow): ResultWire {
  const code = o.code as ObservationCode;
  const recorded = o.resultStatus === 'RECORDED';
  const qualitative = !!QUALITATIVE_RESULTS[code];
  return {
    code,
    value: recorded && !qualitative ? num(o.value) : null,
    qualitative: recorded && qualitative ? (o.value as ResultWire['qualitative']) : null,
    unit: o.unit,
    status: o.resultStatus,
    at: o.clientTime.toISOString(),
  };
}

/** Latest result per known test. `includeSensitive: false` drops HIV and syphilis (CLAUDE.md rule 9). */
export function latestResults(ep: EpisodeRow | undefined, includeSensitive: boolean): ResultWire[] {
  const obs = allObservations(ep);
  const out: ResultWire[] = [];
  for (const code of observationCodeWire.options) {
    if (!includeSensitive && SENSITIVE_CODES.includes(code)) continue;
    const o = latestObservation(obs, code);
    if (o) out.push(toResultWire(o));
  }
  return out;
}

export function dueStatus(ep: EpisodeRow | undefined, now = new Date()): MotherWire['dueStatus'] {
  if (!ep || ep.status !== 'ACTIVE') return 'ON_TRACK';
  const pending = ep.contacts.filter((c) => !c.completedAt).sort((a, b) => a.scheduledAt.getTime() - b.scheduledAt.getTime())[0];
  if (!pending) return 'ON_TRACK';
  const due = kampalaDate(pending.scheduledAt);
  const today = kampalaDate(now);
  return due < today ? 'OVERDUE' : due === today ? 'DUE' : 'ON_TRACK';
}

export function toFlagWire(f: EpisodeRow['riskFlags'][number]) {
  return {
    id: f.id,
    ruleCode: f.ruleCode,
    ruleVersion: f.ruleVersion,
    kind: f.kind as 'FINDING' | 'UNRESOLVED',
    severity: f.severity as 'ELEVATED' | 'HIGH',
    evidence: (f.evidence ?? {}) as Record<string, unknown>,
    message: f.message,
    status: f.status as 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED',
  };
}

/** Database rows to the contract's database-shaped mother. Formatting for display is the web's job. */
export function toMotherWire(m: MotherRow, now = new Date()): MotherWire {
  const ep = m.episodes[0];
  const obs = allObservations(ep);
  const sys = latestObservation(obs, 'BP_SYSTOLIC');
  const dia = latestObservation(obs, 'BP_DIASTOLIC');
  const hb = latestObservation(obs, 'HB');
  const wt = latestObservation(obs, 'WEIGHT_KG');
  const s = sys?.resultStatus === 'RECORDED' ? num(sys.value) : null;
  const d = dia?.resultStatus === 'RECORDED' ? num(dia.value) : null;
  const completed = (ep?.contacts ?? []).filter((c) => c.completedAt);
  const lastContact = completed.map((c) => c.completedAt!).sort((a, b) => b.getTime() - a.getTime())[0];

  return {
    id: m.id,
    code: m.code,
    dueStatus: dueStatus(ep, now),
    name: m.name,
    age: ageYears(m, now),
    gravida: ep?.gravida ?? 0,
    anc: completed.filter((c) => c.type === 'ANC').length,
    edd: ep ? isoDate(ep.edd) : isoDate(now),
    village: m.village,
    risk: ep?.riskLevel ?? 'NONE',
    bloodGroup: m.bloodGroup,
    phone: m.phone,
    kin: m.nextOfKin[0]?.name ?? null,
    latestBp: s !== null && d !== null ? { systolic: Math.round(s), diastolic: Math.round(d) } : null,
    latestHb: hb ? { value: hb.resultStatus === 'RECORDED' ? num(hb.value) : null, status: hb.resultStatus } : null,
    latestWeightKg: wt?.resultStatus === 'RECORDED' ? num(wt.value) : null,
    lastContactAt: lastContact ? lastContact.toISOString() : null,
    flags: (ep?.riskFlags ?? []).map(toFlagWire),
    ...(ep?.delivery ? { delivered: { at: ep.delivery.deliveredAt.toISOString(), mode: ep.delivery.mode } } : {}),
    careId: m.careId,
    nationalId: m.nationalId,
    ancCardNo: m.ancCardNo,
    // Staff at her own facility see every result, sensitive ones included; the route checks that.
    latestResults: latestResults(ep, true),
  };
}

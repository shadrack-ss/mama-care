import { buildSummary } from './summary';
import { ConflictException, ForbiddenException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { OBSERVATION_UNITS, normalizePhone, phoneKey } from '@mama-care/shared';
import type {
  DuplicateCandidateWire,
  MotherSummaryWire,
  HomeSummaryWire,
  MessageWire,
  MotherProfileWire,
  MotherWire,
  RecordContactRequest,
  RecordDeliveryRequest,
  RecordObservationRequest,
  RegisterMotherRequest,
  TimelineEntryWire,
  UpdateMotherRequest,
} from '@mama-care/shared';
import { randomBytes } from 'node:crypto';
import { uuidv7 } from 'uuidv7';
import { AuditService } from '../audit/audit.service';
import { CARE_ROLES, facilitiesWith, requireRole, type AuthUser } from '../auth/current-user';
import { PrismaService } from '../prisma/prisma.service';
import { ageYears, kampalaDate, latestResults, motherInclude, toMotherWire } from './mother-view';
import { scoreDuplicate } from './duplicates';
import { RiskService, type ObstetricHistory } from './risk.service';
import { eddFromLmp, pncDates, remainingAncDates } from './schedule';
import type { Tx } from './types';

const UNITS: Record<string, string> = OBSERVATION_UNITS as Record<string, string>;

/** A stored result: the number as text, or the qualitative answer (POSITIVE, PLUS_2...). */
const storedValue = (o: { value?: number; qualitative?: string }) =>
  o.qualitative !== undefined ? o.qualitative : o.value !== undefined ? String(o.value) : null;

/** Mama Care ID: MC- and 8 hex digits, unique across facilities (checked by the unique index). */
export function newCareId(): string {
  const h = randomBytes(4).toString('hex').toUpperCase();
  return `MC-${h.slice(0, 4)}-${h.slice(4)}`;
}
const DAY = 864e5;

@Injectable()
export class MothersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly risk: RiskService,
  ) {}

  // ---------- reads ----------

  async list(user: AuthUser): Promise<MotherWire[]> {
    const facilities = facilitiesWith(user, CARE_ROLES);
    if (!facilities.length) throw new ForbiddenException('Requires NURSING or CLINICAL at a facility');
    const rows = await this.prisma.mother.findMany({
      where: { facilityId: { in: facilities }, duplicateOfId: null },
      include: motherInclude,
      orderBy: { name: 'asc' },
    });
    const now = new Date();
    return rows.map((m) => toMotherWire(m, now));
  }

  /**
   * Possible existing records before registering (REG-12): name, phone, village and age compared with
   * the mothers at the user's OWN facilities only (cross-facility is exact-ID lookup, rule 10).
   * Returns candidates for the nurse to judge; never merges and never blocks registration.
   * Audited with counts only: the typed name and phone are personal data and stay out of the log.
   */
  async duplicateCheck(
    user: AuthUser,
    req: { name: string; village: string; dateOfBirth?: string; estimatedAge?: number; phone?: string },
  ): Promise<DuplicateCandidateWire[]> {
    const facilities = facilitiesWith(user, CARE_ROLES);
    if (!facilities.length) throw new ForbiddenException('Requires NURSING or CLINICAL at a facility');
    const now = new Date();
    const age = req.dateOfBirth ? ageYears({ dateOfBirth: new Date(req.dateOfBirth), estimatedAge: null }, now) : req.estimatedAge ?? null;
    const rows = await this.prisma.mother.findMany({
      where: { facilityId: { in: facilities }, duplicateOfId: null },
      select: {
        id: true, code: true, careId: true, name: true, village: true, phone: true, dateOfBirth: true, estimatedAge: true,
        facilityId: true, serverReceivedAt: true,
        episodes: { orderBy: { serverReceivedAt: 'desc' }, take: 1, select: { edd: true, contacts: { where: { completedAt: { not: null } }, orderBy: { completedAt: 'desc' }, take: 1, select: { completedAt: true, facilityId: true } } } },
      },
    });
    const scored = rows
      .map((m) => ({ m, s: scoreDuplicate({ name: req.name, village: req.village, ageYears: age, phone: req.phone }, { name: m.name, village: m.village, ageYears: ageYears(m, now), phone: m.phone }) }))
      .filter((x) => x.s.band)
      .sort((a, b) => b.s.score - a.s.score)
      .slice(0, 5);
    const facIds = [...new Set(scored.flatMap(({ m }) => [m.facilityId, m.episodes[0]?.contacts[0]?.facilityId].filter((x): x is string => !!x)))];
    const names = new Map((await this.prisma.facility.findMany({ where: { id: { in: facIds } }, select: { id: true, name: true } })).map((f) => [f.id, f.name] as const));
    await this.prisma.$transaction((tx) =>
      this.audit.append(tx, {
        actorId: user.id, facilityId: facilities[0], action: 'mother.duplicate_check', entity: 'mother',
        detail: { candidates: scored.length, strong: scored.filter((x) => x.s.band === 'STRONG').length },
      }),
    );
    const fmt = (d: Date) => d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Africa/Kampala' });
    return scored.map(({ m, s }) => {
      const ep = m.episodes[0];
      const last = ep?.contacts[0];
      return {
        motherId: m.id,
        motherCode: m.careId ?? m.code,
        name: m.name,
        score: s.score,
        band: s.band!,
        ageYears: ageYears(m, now),
        village: m.village,
        phoneEnds: m.phone ? m.phone.replace(/\D/g, '').slice(-3) : '---',
        lastSeenFacility: names.get(last?.facilityId ?? m.facilityId) ?? '',
        lastSeenAt: (last?.completedAt ?? m.serverReceivedAt).toISOString(),
        edd: ep ? fmt(ep.edd) : '',
      };
    });
  }

  /**
   * Find a mother registered at ANY facility by an exact Mama Care ID or national ID (v2.4), for a
   * mother who arrives without a referral. Any NURSING or CLINICAL user may look up; they get a
   * short summary with no sensitive results and no history. Every lookup is audited, matched or not,
   * without the identifier itself (it is personal data).
   */
  async lookup(user: AuthUser, identifier: string): Promise<MotherSummaryWire[]> {
    const facilities = facilitiesWith(user, CARE_ROLES);
    if (!facilities.length) throw new ForbiddenException('Requires NURSING or CLINICAL at a facility');
    const raw = identifier.trim();
    const byCareId = /^MC-[0-9A-F]{4}-[0-9A-F]{4}$/i.test(raw);
    const rows = await this.prisma.mother.findMany({
      where: byCareId ? { careId: raw.toUpperCase(), duplicateOfId: null } : { nationalId: raw, duplicateOfId: null },
      include: motherInclude,
      take: 5,
    });
    const names = new Map(
      (await this.prisma.facility.findMany({ where: { id: { in: rows.map((r) => r.facilityId) } }, select: { id: true, name: true } })).map((f) => [f.id, f.name] as const),
    );
    await this.prisma.$transaction((tx) =>
      this.audit.append(tx, {
        actorId: user.id,
        facilityId: facilities[0],
        action: 'mother.lookup',
        entity: 'mother',
        entityId: rows.length === 1 ? rows[0]!.id : undefined,
        detail: { by: byCareId ? 'careId' : 'nationalId', matched: rows.length, motherIds: rows.map((r) => r.id) },
      }),
    );
    const now = new Date();
    // Does the caller's facility already hold a grant for any of them?
    const grants = await this.prisma.recordAccess.findMany({
      where: { motherId: { in: rows.map((r) => r.id) }, facilityId: { in: facilities }, revokedAt: null, expiresAt: { gt: now } },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((m) => {
      const g = grants.find((x) => x.motherId === m.id);
      return buildSummary(m, names.get(m.facilityId) ?? '', now, { includeSensitive: false, access: g ? { id: g.id, expiresAt: g.expiresAt.toISOString() } : null });
    });
  }

  private async authorised(user: AuthUser, motherId: string) {
    const m = await this.prisma.mother.findUnique({ where: { id: motherId }, select: { id: true, facilityId: true } });
    if (!m) throw new NotFoundException('Mother not found');
    requireRole(user, m.facilityId, CARE_ROLES);
    return m;
  }

  async view(motherId: string, tx: Tx | PrismaService = this.prisma): Promise<MotherWire> {
    const m = await tx.mother.findUniqueOrThrow({ where: { id: motherId }, include: motherInclude });
    return toMotherWire(m);
  }

  private async activeEpisode(tx: Tx, motherId: string) {
    const ep = await tx.pregnancyEpisode.findFirst({
      where: { motherId, status: 'ACTIVE' },
      orderBy: { serverReceivedAt: 'desc' },
    });
    if (!ep) throw new UnprocessableEntityException('This mother has no active pregnancy');
    return ep;
  }

  // ---------- editing a mother ----------

  private async editable(user: AuthUser, motherId: string) {
    const m = await this.prisma.mother.findFirst({ where: { id: motherId, duplicateOfId: null }, include: { nextOfKin: { orderBy: [{ clientTime: 'asc' }, { idemKey: 'asc' }] } } });
    if (!m) throw new NotFoundException('Mother not found');
    requireRole(user, m.facilityId, CARE_ROLES); // her own facility, not a facility that merely has access to her record
    return m;
  }

  /** What the edit form starts from: the fields her facility may change, with full phone numbers (they already see them). */
  async profile(user: AuthUser, motherId: string): Promise<MotherProfileWire> {
    const m = await this.editable(user, motherId);
    const [ep, consent] = await Promise.all([
      this.prisma.pregnancyEpisode.findFirst({ where: { motherId, status: 'ACTIVE' }, orderBy: { serverReceivedAt: 'desc' } }),
      this.prisma.consent.findMany({ where: { motherId, purpose: 'SMS_MOTHER' }, orderBy: { grantedAt: 'asc' } }),
    ]);
    const last = consent[consent.length - 1];
    return {
      id: m.id, name: m.name, village: m.village, phone: m.phone, languageCode: m.languageCode as MotherProfileWire['languageCode'], bloodGroup: m.bloodGroup,
      dateOfBirth: m.dateOfBirth ? m.dateOfBirth.toISOString().slice(0, 10) : null, estimatedAge: m.estimatedAge, nationalId: m.nationalId, ancCardNo: m.ancCardNo,
      edd: ep ? ep.edd.toISOString().slice(0, 10) : null, gravida: ep?.gravida ?? null, parity: ep?.para ?? null,
      smsMother: !!last && last.granted && !last.revokedAt && !!m.phone,
      nextOfKin: m.nextOfKin.map((k) => ({ id: k.id, name: k.name, phone: k.phone, relationship: k.relationship })),
    };
  }

  /**
   * A nurse or doctor at her facility corrects what is on her record. Phones are saved as +256XXXXXXXXX. Her Mama Care ID,
   * visits and results are never touched, and the audit entry names the fields that changed, not their values.
   */
  async update(user: AuthUser, motherId: string, req: UpdateMotherRequest): Promise<MotherWire> {
    const m = await this.editable(user, motherId);
    const now = new Date();
    const changed: string[] = [];
    const data: Record<string, unknown> = {};
    const set = (field: string, value: unknown, current: unknown) => { if (value !== undefined && value !== current) { data[field] = value; changed.push(field); } };

    set('name', req.name, m.name);
    set('village', req.village, m.village);
    set('languageCode', req.languageCode, m.languageCode);
    set('bloodGroup', req.bloodGroup, m.bloodGroup);
    set('nationalId', req.nationalId, m.nationalId);
    set('ancCardNo', req.ancCardNo, m.ancCardNo);
    let phone: string | null | undefined;
    if (req.phone !== undefined) {
      phone = req.phone === null ? null : normalizePhone(req.phone);
      if (phone && phone.replace(/\D/g, '').length < 9) throw new UnprocessableEntityException('Check the phone number');
      if (phone) {
        const clash = await this.prisma.$queryRaw<{ id: string }[]>`SELECT id FROM mother WHERE id <> ${motherId}::uuid AND duplicate_of_id IS NULL AND phone IS NOT NULL AND right(regexp_replace(phone, '[^0-9]', '', 'g'), 9) = ${phoneKey(phone)} LIMIT 1`;
        if (clash.length) throw new ConflictException('Another mother already has this phone number. Check it is the right number.');
      }
      set('phone', phone, m.phone);
    }
    if (req.dateOfBirth) { data['dateOfBirth'] = new Date(req.dateOfBirth); data['estimatedAge'] = null; changed.push('dateOfBirth'); }
    else if (req.estimatedAge !== undefined) { data['estimatedAge'] = req.estimatedAge; data['dateOfBirth'] = null; changed.push('estimatedAge'); }

    // She may not become a minor without a guardian on her record (REG-13).
    const newAge = ageYears({ dateOfBirth: (data['dateOfBirth'] as Date | null | undefined) === undefined ? m.dateOfBirth : (data['dateOfBirth'] as Date | null), estimatedAge: (data['estimatedAge'] as number | null | undefined) === undefined ? m.estimatedAge : (data['estimatedAge'] as number | null) }, now);
    if (newAge < 18 && !m.nextOfKin.some((k) => k.relationship.startsWith('Guardian'))) {
      throw new UnprocessableEntityException('A guardian is required when the mother is under 18 (REG-13)');
    }

    const kinEdits = new Map((req.nextOfKin ?? []).map((k) => [k.id, k]));
    for (const id of kinEdits.keys()) if (!m.nextOfKin.some((k) => k.id === id)) throw new UnprocessableEntityException('That next of kin is not on her record');

    await this.prisma.$transaction(async (tx) => {
      if (Object.keys(data).length) await tx.mother.update({ where: { id: motherId }, data });
      for (const k of m.nextOfKin) {
        const e = kinEdits.get(k.id);
        if (!e) continue;
        const next = { name: e.name, phone: normalizePhone(e.phone), relationship: e.relationship };
        if (next.name === k.name && next.phone === k.phone && next.relationship === k.relationship) continue;
        await tx.nextOfKin.update({ where: { id: k.id }, data: next });
        changed.push(`nextOfKin:${k.relationship.startsWith('Guardian') ? 'guardian' : k.id.slice(-4)}`);
      }
      // Pregnancy fields live on her active episode.
      if (req.edd !== undefined || req.gravida !== undefined || req.parity !== undefined) {
        const ep = await this.activeEpisode(tx, motherId);
        const ed: Record<string, unknown> = {};
        if (req.edd && req.edd !== ep.edd.toISOString().slice(0, 10)) { ed['edd'] = new Date(req.edd); changed.push('edd'); }
        if (req.gravida !== undefined && req.gravida !== ep.gravida) { ed['gravida'] = req.gravida; changed.push('gravida'); }
        if (req.parity !== undefined && req.parity !== ep.para) { ed['para'] = req.parity; changed.push('parity'); }
        if (Object.keys(ed).length) await tx.pregnancyEpisode.update({ where: { id: ep.id }, data: ed });
      }
      // Her yes or no to texts is a new consent entry, never an edit of an old one (REG-10).
      if (req.smsMother !== undefined) {
        await tx.consent.create({
          data: {
            id: uuidv7(), motherId, facilityId: m.facilityId, purpose: 'SMS_MOTHER', granted: req.smsMother && !!(phone === undefined ? m.phone : phone),
            grantedAt: now, grantedBy: user.id, consentingParty: 'MOTHER', clientTime: now, idemKey: `edit:${uuidv7()}`,
          },
        });
        changed.push('smsMother');
      }
      if (changed.length) {
        // Age, due date and the number of pregnancies change what her risk flags say.
        if (['dateOfBirth', 'estimatedAge', 'edd', 'gravida', 'parity'].some((f) => changed.includes(f))) {
          const ep = await tx.pregnancyEpisode.findFirst({ where: { motherId, status: 'ACTIVE' }, orderBy: { serverReceivedAt: 'desc' }, select: { id: true } });
          if (ep) await this.risk.reevaluate(tx, ep.id, now);
        }
        // A code sent to her old number must not sign anyone in.
        if (changed.includes('phone') && m.phone) await tx.familyCode.deleteMany({ where: { phoneKey: phoneKey(m.phone) } });
        await this.audit.append(tx, { actorId: user.id, facilityId: m.facilityId, action: 'mother.update', entity: 'mother', entityId: motherId, detail: { fields: changed } });
      }
    });
    return this.view(motherId);
  }

  // ---------- registration ----------

  async register(user: AuthUser, req: RegisterMotherRequest): Promise<MotherWire> {
    requireRole(user, req.facilityId, CARE_ROLES);
    const again = await this.prisma.mother.findFirst({ where: { OR: [{ idemKey: req.idemKey }, { id: req.id }] } });
    if (again) return this.view(again.id); // a replayed registration returns the earlier answer

    const now = new Date();
    const dob = req.dateOfBirth ? new Date(req.dateOfBirth) : null;
    const age = ageYears({ dateOfBirth: dob, estimatedAge: req.estimatedAge ?? null }, now);
    if (age < 18 && !req.guardian) {
      throw new UnprocessableEntityException('A guardian is required when the mother is under 18 (REG-13)');
    }
    const edd = req.edd ? new Date(req.edd) : eddFromLmp(new Date(req.lmp!)); // decision O2
    const history: ObstetricHistory = {
      previousCaesarean: req.riskFactors.includes('PREVIOUS_CAESAREAN'),
      sickleCellDisease: req.riskFactors.includes('SICKLE_CELL'),
      multiples: req.riskFactors.includes('MULTIPLES'),
      chronicHypertension: req.riskFactors.includes('CHRONIC_HYPERTENSION'),
      other: req.riskFactors.includes('OTHER'),
    };
    const clientTime = new Date(req.clientTime);
    const consentingParty = req.guardian ? 'GUARDIAN' : 'MOTHER';

    await this.prisma.$transaction(async (tx) => {
      const code = await nextMotherCode(tx, req.facilityId);
      await tx.mother.create({
        data: {
          id: req.id, idemKey: req.idemKey, facilityId: req.facilityId, code, name: req.name.trim(),
          dateOfBirth: dob, estimatedAge: req.estimatedAge ?? null, village: req.village.trim(),
          phone: req.phone ? normalizePhone(req.phone) : null, languageCode: req.languageCode, bloodGroup: req.bloodGroup ?? null,
          careId: await uniqueCareId(tx), nationalId: req.nationalId?.trim() ?? null, ancCardNo: req.ancCardNo?.trim() ?? null,
          clientTime,
        },
      });
      const kin = [...req.nextOfKin, ...(req.guardian ? [{ ...req.guardian, relationship: `Guardian (${req.guardian.relationship})` }] : [])];
      const kinIds: string[] = [];
      for (const [i, k] of kin.entries()) {
        const id = uuidv7();
        kinIds.push(id);
        await tx.nextOfKin.create({
          data: {
            id, motherId: req.id, facilityId: req.facilityId, relationship: k.relationship, name: k.name.trim(),
            phone: normalizePhone(k.phone), languageCode: req.languageCode, clientTime, idemKey: `${req.idemKey}:kin:${i}`,
          },
        });
      }
      // One consent row per purpose and recipient (REG-10); revocation is a later row, never an update.
      const consent = (purpose: 'STORE_DATA' | 'SMS_MOTHER' | 'SMS_KIN' | 'POSTNATAL_FOLLOW_UP', granted: boolean, key: string, nextOfKinId?: string) =>
        tx.consent.create({
          data: {
            id: uuidv7(), motherId: req.id, nextOfKinId: nextOfKinId ?? null, facilityId: req.facilityId, purpose,
            granted, grantedAt: now, grantedBy: user.id, consentingParty, clientTime, idemKey: `${req.idemKey}:consent:${key}`,
          },
        });
      await consent('STORE_DATA', true, 'store');
      await consent('SMS_MOTHER', req.consent.smsMother && !!req.phone, 'sms-mother');
      await consent('POSTNATAL_FOLLOW_UP', req.consent.postnatalFollowUp, 'pnc');
      for (const [i, kid] of kinIds.slice(0, 2).entries()) await consent('SMS_KIN', req.consent.shareWithKin, `sms-kin-${i}`, kid);

      const episodeId = uuidv7();
      await tx.pregnancyEpisode.create({
        data: {
          id: episodeId, motherId: req.id, facilityId: req.facilityId, edd, gravida: req.gravida, para: req.parity,
          obstetricHistory: history as object, clientTime, idemKey: `${req.idemKey}:episode`,
        },
      });
      for (const [i, at] of remainingAncDates(edd, now).entries()) {
        await tx.contact.create({
          data: {
            id: uuidv7(), episodeId, facilityId: req.facilityId, type: 'ANC', scheduledAt: at, clientTime,
            idemKey: `${req.idemKey}:schedule:${i}`,
          },
        });
      }
      await this.risk.reevaluate(tx, episodeId, now);
      await this.audit.append(tx, {
        actorId: user.id, facilityId: req.facilityId, action: 'mother.register', entity: 'mother', entityId: req.id,
        detail: { code, readAloud: req.consent.readAloud, consentingParty },
      });
    });
    return this.view(req.id);
  }

  // ---------- ANC contact, late results, delivery ----------

  async recordContact(user: AuthUser, motherId: string, req: RecordContactRequest): Promise<MotherWire> {
    const m = await this.authorised(user, motherId);
    if (await this.prisma.contact.findFirst({ where: { OR: [{ idemKey: req.idemKey }, { id: req.id }] } })) {
      return this.view(motherId);
    }
    const now = new Date();
    const clientTime = new Date(req.clientTime);
    await this.prisma.$transaction(async (tx) => {
      const ep = await this.activeEpisode(tx, motherId);
      // This visit fulfils the next scheduled contact if it is due within two weeks.
      const scheduled = await tx.contact.findFirst({
        where: { episodeId: ep.id, completedAt: null, type: 'ANC', scheduledAt: { lte: new Date(now.getTime() + 14 * DAY) } },
        orderBy: { scheduledAt: 'asc' },
        include: { observations: true },
      });
      if (scheduled && scheduled.observations.length === 0) await tx.contact.delete({ where: { id: scheduled.id } });
      await tx.contact.create({
        data: {
          id: req.id, idemKey: req.idemKey, episodeId: ep.id, facilityId: m.facilityId, type: 'ANC',
          scheduledAt: scheduled?.scheduledAt ?? now, completedAt: now, clientTime,
        },
      });
      for (const [i, o] of req.observations.entries()) {
        await tx.observation.create({
          data: {
            id: uuidv7(), contactId: req.id, facilityId: m.facilityId, code: o.code,
            value: o.resultStatus === 'RECORDED' ? storedValue(o) : null,
            unit: o.unit ?? UNITS[o.code] ?? null, resultStatus: o.resultStatus, recordedBy: user.id,
            clientTime, idemKey: `${req.idemKey}:obs:${i}`,
          },
        });
      }
      const pending = await tx.contact.count({ where: { episodeId: ep.id, completedAt: null } });
      if (!pending) {
        await tx.contact.create({
          data: {
            id: uuidv7(), episodeId: ep.id, facilityId: m.facilityId, type: 'ANC',
            scheduledAt: new Date(now.getTime() + 28 * DAY), clientTime: now, idemKey: `${req.idemKey}:next`,
          },
        });
      }
      const result = await this.risk.reevaluate(tx, ep.id, now);
      await this.audit.append(tx, {
        actorId: user.id, facilityId: m.facilityId, action: 'contact.record', entity: 'contact', entityId: req.id,
        detail: { motherId, codes: req.observations.map((o) => `${o.code}:${o.resultStatus}`), riskLevel: result.riskLevel },
      });
    });
    return this.view(motherId);
  }

  /** A late result (for example Hb) against the latest contact; a recorded Hb resolves MISSING_HB. */
  async recordObservation(user: AuthUser, motherId: string, req: RecordObservationRequest): Promise<MotherWire> {
    const m = await this.authorised(user, motherId);
    if (await this.prisma.observation.findFirst({ where: { OR: [{ idemKey: req.idemKey }, { id: req.id }] } })) {
      return this.view(motherId);
    }
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      const ep = await this.activeEpisode(tx, motherId);
      let contact = await tx.contact.findFirst({ where: { episodeId: ep.id, completedAt: { not: null } }, orderBy: { completedAt: 'desc' } });
      if (!contact) {
        contact = await tx.contact.create({
          data: {
            id: uuidv7(), episodeId: ep.id, facilityId: m.facilityId, type: 'ANC', scheduledAt: now, completedAt: now,
            clientTime: now, idemKey: `${req.idemKey}:contact`,
          },
        });
      }
      await tx.observation.create({
        data: {
          id: req.id, idemKey: req.idemKey, contactId: contact.id, facilityId: m.facilityId, code: req.code,
          value: storedValue(req), unit: req.unit ?? UNITS[req.code] ?? null, resultStatus: 'RECORDED',
          recordedBy: user.id, clientTime: new Date(req.clientTime),
        },
      });
      await this.risk.reevaluate(tx, ep.id, now);
      await this.audit.append(tx, {
        actorId: user.id, facilityId: m.facilityId, action: 'observation.record', entity: 'observation', entityId: req.id,
        detail: { motherId, code: req.code },
      });
    });
    return this.view(motherId);
  }

  async recordDelivery(user: AuthUser, motherId: string, req: RecordDeliveryRequest): Promise<MotherWire> {
    const m = await this.authorised(user, motherId);
    if (await this.prisma.delivery.findFirst({ where: { OR: [{ idemKey: req.idemKey }, { id: req.id }] } })) {
      return this.view(motherId);
    }
    const deliveredAt = new Date(req.deliveredAt);
    const loss = req.babyOutcome !== 'LIVE_BIRTH' || req.motherOutcome === 'DIED';
    await this.prisma.$transaction(async (tx) => {
      const ep = await this.activeEpisode(tx, motherId);
      await tx.delivery.create({
        data: {
          id: req.id, idemKey: req.idemKey, episodeId: ep.id, facilityId: m.facilityId, mode: req.mode,
          place: req.place, attendantId: user.id, deliveredAt, clientTime: new Date(req.clientTime),
          complications: { motherOutcome: req.motherOutcome, note: req.note ?? null },
        },
      });
      await tx.newborn.create({
        data: {
          id: uuidv7(), deliveryId: req.id, facilityId: m.facilityId, sex: 'UNKNOWN',
          birthWeightG: req.babyWeightKg ? Math.round(req.babyWeightKg * 1000) : null, outcome: req.babyOutcome,
          clientTime: new Date(req.clientTime), idemKey: `${req.idemKey}:newborn`,
        },
      });
      // Antenatal contacts no longer apply (MSG-14); postnatal checks start unless the mother died.
      await tx.contact.deleteMany({ where: { episodeId: ep.id, completedAt: null, observations: { none: {} } } });
      if (req.motherOutcome !== 'DIED') {
        for (const [i, at] of pncDates(deliveredAt).entries()) {
          await tx.contact.create({
            data: {
              id: uuidv7(), episodeId: ep.id, facilityId: m.facilityId, type: 'PNC', scheduledAt: at,
              clientTime: new Date(req.clientTime), idemKey: `${req.idemKey}:pnc:${i}`,
            },
          });
        }
      }
      await tx.pregnancyEpisode.update({ where: { id: ep.id }, data: { status: loss ? 'CLOSED_LOSS' : 'DELIVERED' } });
      await this.risk.reevaluate(tx, ep.id);
      await this.audit.append(tx, {
        actorId: user.id, facilityId: m.facilityId, action: 'delivery.record', entity: 'delivery', entityId: req.id,
        detail: { motherId, mode: req.mode },
      });
    });
    return this.view(motherId);
  }

  // ---------- home, timeline, messages ----------

  async homeSummary(user: AuthUser): Promise<HomeSummaryWire> {
    const facilities = facilitiesWith(user, CARE_ROLES);
    if (!facilities.length) throw new ForbiddenException('Requires NURSING or CLINICAL at a facility');
    const mothers = await this.list(user);
    const today = kampalaDate(new Date());
    const dueToday = mothers.filter((m) => m.dueStatus === 'DUE');

    const referral = await this.prisma.referral.findFirst({
      where: { fromFacilityId: { in: facilities }, state: { in: ['DISPATCHED', 'DELIVERED', 'ESCALATING', 'ACKNOWLEDGED'] } },
      orderBy: { dispatchedAt: 'desc' },
      include: { toFacility: true, episode: { select: { mother: { select: { name: true } } } }, escalationSteps: { where: { firedAt: { not: null } }, orderBy: [{ cycle: 'desc' }, { level: 'desc' }], take: 1 } },
    });
    const motherName = referral?.episode.mother.name;

    return {
      counts: {
        dueToday: dueToday.length,
        overdue: mothers.filter((m) => m.dueStatus === 'OVERDUE').length,
        flagged: mothers.filter((m) => m.flags.some((f) => f.status !== 'RESOLVED')).length,
      },
      ...(referral
        ? {
            referralInProgress: {
              referralId: referral.id,
              motherName: motherName ?? '',
              toFacility: referral.toFacility.name,
              level: referral.escalationSteps[0]?.level ?? 1,
              acknowledged: referral.state === 'ACKNOWLEDGED',
            },
          }
        : {}),
      today: dueToday.map((m) => ({ motherId: m.id, name: m.name, label: `ANC contact ${m.anc + 1}`, time: today })),
    };
  }

  async timeline(user: AuthUser, motherId: string): Promise<TimelineEntryWire[]> {
    const m = await this.authorised(user, motherId);
    const [contacts, flags, referrals, deliveries, reminders] = await Promise.all([
      this.prisma.contact.findMany({ where: { episode: { motherId }, completedAt: { not: null } }, include: { observations: true } }),
      this.prisma.riskFlag.findMany({ where: { episode: { motherId } } }),
      this.prisma.referral.findMany({ where: { episode: { motherId } }, include: { toFacility: true } }),
      this.prisma.delivery.findMany({ where: { episode: { motherId } } }),
      this.prisma.notification.findMany({ where: { motherId, recipientLabel: { in: ['Mother', 'Next of kin'] } } }),
    ]);
    await this.prisma.$transaction((tx) =>
      this.audit.append(tx, { actorId: user.id, facilityId: m.facilityId, action: 'mother.view_timeline', entity: 'mother', entityId: motherId }),
    );
    const out: TimelineEntryWire[] = [
      ...contacts.map((c) => ({
        at: c.completedAt!.toISOString(),
        kind: 'ANC' as const,
        title: c.type === 'ANC' ? 'ANC contact' : 'Postnatal check',
        detail: c.observations.map((o) => (o.resultStatus === 'RECORDED' ? `${o.code} ${o.value}${o.unit ? ` ${o.unit}` : ''}` : `${o.code} ${o.resultStatus.toLowerCase().replace('_', ' ')}`)).join(', '),
      })),
      ...flags.map((f) => ({ at: f.raisedAt.toISOString(), kind: 'FLAG' as const, title: f.message, detail: `${f.severity} · ${f.status.toLowerCase()}` })),
      ...referrals.map((r) => ({ at: (r.dispatchedAt ?? r.createdAt).toISOString(), kind: 'REFERRAL' as const, title: `Referred to ${r.toFacility.name}`, detail: `${r.urgency} · ${r.state.toLowerCase().replace(/_/g, ' ')}` })),
      ...deliveries.map((d) => ({ at: d.deliveredAt.toISOString(), kind: 'DELIVERY' as const, title: 'Delivery recorded', detail: `${d.mode} at ${d.place}` })),
      ...reminders.map((n) => ({ at: (n.sentAt ?? new Date()).toISOString(), kind: 'REMINDER' as const, title: `SMS to ${n.recipientLabel.toLowerCase()}`, detail: n.deliveryStatus.toLowerCase() })),
    ];
    return out.sort((a, b) => b.at.localeCompare(a.at));
  }

  async messages(user: AuthUser, motherId: string): Promise<MessageWire[]> {
    await this.authorised(user, motherId);
    const rows = await this.prisma.notification.findMany({ where: { motherId }, orderBy: { sentAt: 'desc' } });
    const statuses = new Set(['QUEUED', 'SENT', 'DELIVERED', 'FAILED_RETRIED', 'FAILED', 'HELD_QUIET_HOURS', 'SUPPRESSED']);
    return rows.map((n) => ({
      id: n.id,
      motherId,
      at: (n.sentAt ?? n.deliveredAt ?? new Date()).toISOString(),
      channel: n.channel,
      to: n.recipientLabel as MessageWire['to'],
      text: n.body,
      status: (statuses.has(n.deliveryStatus) ? n.deliveryStatus : 'QUEUED') as MessageWire['status'],
      ...(n.suppressedReason ? { reason: n.suppressedReason } : n.deliveryStatus === 'FAILED' && n.lastError ? { reason: n.lastError } : {}),
    }));
  }
}

/** Next per-facility code, e.g. M-0039 (decision O4). Serialised per facility by an advisory lock. */
export async function nextMotherCode(tx: Tx, facilityId: string): Promise<string> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${facilityId}))`;
  const rows = await tx.$queryRaw<{ n: number | null }[]>`
    SELECT MAX(CAST(SUBSTRING(code FROM 3) AS INTEGER)) AS n FROM mother
    WHERE facility_id = ${facilityId}::uuid AND code ~ '^M-[0-9]+$'`;
  return `M-${String((rows[0]?.n ?? 0) + 1).padStart(4, '0')}`;
}

/** A fresh Mama Care ID not yet used (8 hex digits: a clash is rare, but checked). */
export async function uniqueCareId(tx: Tx): Promise<string> {
  for (;;) {
    const id = newCareId();
    if (!(await tx.mother.findUnique({ where: { careId: id }, select: { id: true } }))) return id;
  }
}

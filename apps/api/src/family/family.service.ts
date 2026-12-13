import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import type {
  FamilyHelpRequest,
  FamilyHelpResponse,
  FamilyReportRequest,
  FamilyReportResponse,
  FamilySharingWire,
  FamilyVerifyResponse,
  FamilyViewWire,
} from '@mama-care/shared';
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { uuidv7 } from 'uuidv7';
import { AuditService } from '../audit/audit.service';
import type { FamilyViewer } from '../auth/current-user';
import { signFamilyToken } from '../auth/token';
import { ageYears, isoDate } from '../mothers/mother-view';
import { NotificationService, TEMPLATES } from '../notifications/notification.service';
import { PrismaService } from '../prisma/prisma.service';

const CODE_TTL_MS = 10 * 60_000;
const MAX_ATTEMPTS = 5;
/** A new code for the same phone at most this often, so the SMS cannot be used to spam a number. */
const RESEND_AFTER_MS = 20_000;
const DAY = 86_400_000;
const WRONG_CODE = 'That code is not right. Ask for a new one.';

/** The defaults when a mother has not chosen yet (matches the web mock). */
export const DEFAULT_SHARING: FamilySharingWire = { referral: true, facility: true, urgency: true, instructions: true, reminders: true };

/** +256 700 000 013, 0700000013 and 256700000013 are the same number: compare the last 9 digits. */
export function phoneKey(phone: string): string | null {
  const d = phone.replace(/\D/g, '');
  return d.length >= 9 ? d.slice(-9) : null;
}

interface Person {
  motherId: string;
  facilityId: string;
  role: 'MOTHER' | 'KIN';
  kinId: string | null;
  viewerName: string;
  phone: string;
}

/**
 * Family access (contract section 8): a mother or her next of kin signs in with a phone number and
 * an SMS code, then sees only what the role allows. Self-reports never become clinical observations.
 */
@Injectable()
export class FamilyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notify: NotificationService,
  ) {}

  // ---------- sign-in ----------

  /** Demo environments only: who can sign in. A real server (no FAMILY_DEMO_CODES) returns nothing. */
  async demoAccounts(): Promise<{ phone: string; name: string; role: 'MOTHER' | 'KIN'; relation: string }[]> {
    if (process.env.FAMILY_DEMO_CODES !== 'true') return [];
    const mothers = await this.prisma.mother.findMany({
      select: { name: true, phone: true, village: true, nextOfKin: { select: { name: true, phone: true, relationship: true } } },
      orderBy: { name: 'asc' },
      take: 200,
    });
    const out: { phone: string; name: string; role: 'MOTHER' | 'KIN'; relation: string }[] = [];
    for (const m of mothers) {
      if (m.phone) out.push({ phone: m.phone, name: m.name, role: 'MOTHER', relation: `Mother · ${m.village}` });
      for (const k of m.nextOfKin) out.push({ phone: k.phone, name: k.name, role: 'KIN', relation: `${k.relationship} of ${m.name}` });
    }
    return out;
  }

  /** Always `{ ok: true }`, known number or not. `demoCode` only where FAMILY_DEMO_CODES=true. */
  async requestCode(phone: string, now = new Date()): Promise<{ ok: true; demoCode?: string }> {
    const key = phoneKey(phone);
    const person = key ? await this.findPerson(key) : null;
    if (!key || !person) return { ok: true };

    const existing = await this.prisma.familyCode.findUnique({ where: { phoneKey: key } });
    if (existing && now.getTime() - existing.createdAt.getTime() < RESEND_AFTER_MS) return { ok: true };

    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const idemKey = `family-code:${uuidv7()}`;
    await this.prisma.$transaction(async (tx) => {
      const data = { codeHash: hashCode(key, code), attempts: 0, expiresAt: new Date(now.getTime() + CODE_TTL_MS), createdAt: now };
      await tx.familyCode.upsert({ where: { phoneKey: key }, create: { phoneKey: key, ...data }, update: data });
      await this.notify.send(tx, {
        facilityId: person.facilityId,
        motherId: person.motherId,
        channel: 'SMS',
        recipient: person.phone,
        recipientLabel: person.role === 'MOTHER' ? 'Mother' : 'Next of kin',
        templateCode: 'FAMILY_CODE',
        body: TEMPLATES.familyCode(code),
        loggedBody: TEMPLATES.familyCode('******'),
        idemKey,
      });
      await this.audit.append(tx, {
        facilityId: person.facilityId,
        action: 'family.request_code',
        entity: 'mother',
        entityId: person.motherId,
        detail: { role: person.role },
      });
    });
    // The text goes out only now, after the code is committed, and is never stored (the log keeps a redacted copy).
    await this.notify.deliverNow(idemKey, person.phone, TEMPLATES.familyCode(code));
    return process.env.FAMILY_DEMO_CODES === 'true' ? { ok: true, demoCode: code } : { ok: true };
  }

  async verify(phone: string, code: string, now = new Date()): Promise<FamilyVerifyResponse> {
    const key = phoneKey(phone);
    if (!key) throw new UnauthorizedException(WRONG_CODE);
    const ok = await this.prisma.$transaction(async (tx) => {
      // Lock the row so two guesses at once cannot both use the same attempt; read it through Prisma
      // so the TIMESTAMP columns come back as UTC whatever the database's TimeZone is.
      await tx.$queryRaw`SELECT 1 FROM family_code WHERE phone_key = ${key} FOR UPDATE`;
      const row = await tx.familyCode.findUnique({ where: { phoneKey: key } });
      if (!row) return false;
      if (row.expiresAt.getTime() <= now.getTime()) {
        await tx.familyCode.delete({ where: { phoneKey: key } });
        return false;
      }
      const given = Buffer.from(hashCode(key, code), 'hex');
      const stored = Buffer.from(row.codeHash, 'hex');
      if (given.length === stored.length && timingSafeEqual(given, stored)) {
        await tx.familyCode.delete({ where: { phoneKey: key } });
        return true;
      }
      if (row.attempts + 1 >= MAX_ATTEMPTS) await tx.familyCode.delete({ where: { phoneKey: key } });
      else await tx.familyCode.update({ where: { phoneKey: key }, data: { attempts: { increment: 1 } } });
      return false;
    });
    const person = ok ? await this.findPerson(key) : null;
    if (!person) throw new UnauthorizedException(WRONG_CODE);

    await this.prisma.$transaction((tx) =>
      this.audit.append(tx, {
        facilityId: person.facilityId,
        action: 'family.sign_in',
        entity: 'mother',
        entityId: person.motherId,
        detail: { role: person.role },
      }),
    );
    return {
      accessToken: signFamilyToken(person.motherId, person.role, person.kinId, now.getTime()),
      role: person.role,
      viewerName: person.viewerName,
    };
  }

  /** The mother's own number wins; otherwise the most recently registered next of kin with that number. */
  private async findPerson(key: string): Promise<Person | null> {
    const mothers = await this.prisma.$queryRaw<{ id: string; facility_id: string; name: string; phone: string }[]>`
      SELECT id, facility_id, name, phone FROM mother
      WHERE phone IS NOT NULL AND RIGHT(regexp_replace(phone, '\\D', '', 'g'), 9) = ${key}
      ORDER BY server_received_at DESC LIMIT 1`;
    const m = mothers[0];
    if (m) return { motherId: m.id, facilityId: m.facility_id, role: 'MOTHER', kinId: null, viewerName: m.name, phone: m.phone };
    const kin = await this.prisma.$queryRaw<{ id: string; mother_id: string; facility_id: string; name: string; phone: string }[]>`
      SELECT k.id, k.mother_id, m.facility_id, k.name, k.phone FROM next_of_kin k JOIN mother m ON m.id = k.mother_id
      WHERE RIGHT(regexp_replace(k.phone, '\\D', '', 'g'), 9) = ${key}
      ORDER BY k.server_received_at DESC LIMIT 1`;
    const k = kin[0];
    return k ? { motherId: k.mother_id, facilityId: k.facility_id, role: 'KIN', kinId: k.id, viewerName: k.name, phone: k.phone } : null;
  }

  // ---------- the view ----------

  async me(viewer: FamilyViewer, now = new Date()): Promise<FamilyViewWire> {
    const isMother = viewer.role === 'MOTHER';
    const m = await this.prisma.mother.findUniqueOrThrow({
      where: { id: viewer.motherId },
      include: {
        nextOfKin: { orderBy: { clientTime: 'asc' } },
        episodes: {
          orderBy: { serverReceivedAt: 'desc' },
          take: 1,
          include: {
            contacts: { orderBy: { scheduledAt: 'asc' }, include: { observations: { where: { supersededBy: null } } } },
            referrals: { orderBy: { createdAt: 'desc' }, include: { toFacility: { select: { name: true } } } },
          },
        },
      },
    });
    const sharingRow = await this.prisma.familySharing.findUnique({ where: { motherId: m.id } });
    const sharing: FamilySharingWire = sharingRow
      ? { referral: sharingRow.referral, facility: sharingRow.facility, urgency: sharingRow.urgency, instructions: sharingRow.instructions, reminders: sharingRow.reminders }
      : DEFAULT_SHARING;
    const facilityNames = new Map(
      (await this.prisma.facility.findMany({ select: { id: true, name: true } })).map((f) => [f.id, f.name] as const),
    );
    const clinicName = facilityNames.get(m.facilityId) ?? 'your clinic';
    const ep = m.episodes[0];
    const kinName = m.nextOfKin[0]?.name ?? null;

    // Pregnancy facts: the mother only.
    const weeksToEdd = ep ? (ep.edd.getTime() - now.getTime()) / (7 * DAY) : NaN;
    const weeks = ep?.status === 'ACTIVE' && weeksToEdd > -2 && weeksToEdd < 40 ? Math.max(1, Math.round(40 - weeksToEdd)) : null;

    // Next visit: the mother always; a next of kin only if she shares reminders.
    const completed = (ep?.contacts ?? []).filter((c) => c.completedAt);
    const pending = (ep?.contacts ?? []).find((c) => !c.completedAt);
    const nextContact =
      pending && (isMother || sharing.reminders)
        ? {
            label: pending.type === 'PNC' ? 'Postnatal check' : `Contact ${completed.filter((c) => c.type === 'ANC').length + 1}`,
            at: pending.scheduledAt.toISOString(),
            facility: facilityNames.get(pending.facilityId) ?? clinicName,
          }
        : null;

    // ANC history in plain terms: the mother only, never a next of kin.
    const contacts: FamilyViewWire['contacts'] = isMother
      ? completed
          .filter((c) => c.type === 'ANC')
          .sort((a, b) => a.completedAt!.getTime() - b.completedAt!.getTime())
          .map((c, i) => {
            const obs = (code: string) => c.observations.find((o) => o.code === code);
            const num = (code: string) => {
              const o = obs(code);
              return o?.resultStatus === 'RECORDED' && o.value != null ? Number(o.value) : null;
            };
            const sys = num('BP_SYSTOLIC');
            const dia = num('BP_DIASTOLIC');
            const hbObs = obs('HB');
            const hb = hbObs ? { value: hbObs.resultStatus === 'RECORDED' && hbObs.value != null ? Number(hbObs.value) : null, status: hbObs.resultStatus } : null;
            return {
              n: i + 1,
              at: c.completedAt!.toISOString(),
              facility: facilityNames.get(c.facilityId) ?? clinicName,
              bp: sys != null && dia != null ? { systolic: sys, diastolic: dia } : null,
              weightKg: num('WEIGHT_KG'),
              hb,
              // A missing result is its own follow-up, never silence (CLAUDE.md rule 5). Ranges are
              // judged by the clinic, so out-of-range is shown through the clinic's flags, not here.
              followUp: !hb || hb.status !== 'RECORDED' || sys == null || dia == null,
              details: visitDetails(c.observations),
            };
          })
      : [];

    // Referral: the latest open one; a next of kin sees it only if she shares it, and only the parts she shares.
    const ref = ep?.referrals.find((r) => !r.state.startsWith('CLOSED'));
    const showRef = !!ref && (isMother || sharing.referral);
    const to = ref?.toFacility.name ?? '';
    const urgent = ref?.urgency !== 'ROUTINE';
    let referral: FamilyViewWire['referral'] = null;
    if (ref && showRef) {
      referral = {
        state: ref.state,
        ...(isMother || sharing.urgency ? { urgency: ref.urgency } : {}),
        ...(isMother || sharing.facility ? { facility: to, facilityPhone: null } : {}),
        ...(isMother || sharing.instructions
          ? {
              instructions: urgent
                ? `Bring your clinic card and go with ${kinName ?? 'someone you trust'}. Do not wait for the next visit.`
                : 'Please prepare to go. Bring your clinic card.',
            }
          : {}),
        ...(isMother ? { plainReason: plainReason(ref.reason), times: await this.stageTimes(ref) } : {}),
      };
    }

    const messages: FamilyViewWire['messages'] = [];
    if (ref && showRef) {
      const ackd = ['ACKNOWLEDGED', 'ARRIVED'].includes(ref.state);
      messages.push({
        id: `ref-${ref.id}`,
        at: (ref.dispatchedAt ?? ref.createdAt).toISOString(),
        kind: 'REFERRAL',
        title: 'Referred',
        text: isMother
          ? ackd
            ? `Your referral to ${to} is received. Please go now and bring your clinic card.`
            : `You have been referred to ${to}. Please get ready to go and bring your clinic card.`
          : `A referral has been made${sharing.facility ? ` to ${to}` : ''}.`,
        ...(urgent && (isMother || sharing.urgency) ? { urgent: true } : {}),
      });
    }
    if (nextContact) {
      messages.push({
        id: `next-${pending!.id}`,
        at: now.toISOString(),
        kind: 'REMINDER',
        title: 'Next visit',
        text: `${isMother ? 'Your' : 'Her'} next visit is on ${new Date(nextContact.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Africa/Kampala' })} at ${nextContact.facility}.`,
      });
    }

    // Texts her clinic sent her (a nurse's or doctor's message, a visit reminder, a text to every mother) are also kept here, so
    // the app shows what her phone received. Sign-in codes and anything not actually sent are left out.
    if (isMother) {
      const SKIP = ['FAMILY_CODE', 'ACCESS_CODE'];
      const rows = await this.prisma.notification.findMany({
        where: { motherId: m.id, recipientLabel: 'Mother', channel: 'SMS', deliveryStatus: { not: 'SUPPRESSED' }, templateCode: { notIn: SKIP } },
        orderBy: { id: 'desc' },
        take: 20,
      });
      const titleOf = (code: string) =>
        code === 'MANUAL_COME_TO_CLINIC' ? 'Please come to the clinic'
        : code === 'MANUAL_CALL_CLINIC' ? 'Please call the clinic'
        : code === 'MANUAL_VISIT_REMINDER' || code === 'REMINDER_BEFORE' || code === 'REMINDER_DAY' ? 'Clinic visit'
        : code === 'REMINDER_MISSED' ? 'We missed you'
        : `From ${clinicName}`;
      for (const n of rows) {
        messages.push({
          id: `sms-${n.id}`, at: (n.sentAt ?? uuidv7Time(n.id)).toISOString(), kind: 'CLINIC', title: titleOf(n.templateCode), text: n.body,
          ...(n.templateCode === 'MANUAL_COME_TO_CLINIC' ? { urgent: true } : {}),
        });
      }
      messages.sort((a, b) => b.at.localeCompare(a.at));
    }

    const view: FamilyViewWire = {
      role: viewer.role,
      viewerName: viewer.viewerName,
      mother: isMother
        ? {
            name: m.name,
            weeks,
            ...(ep ? { edd: isoDate(ep.edd) } : {}),
            ageYears: ageYears(m, now),
            village: m.village,
          }
        : { name: m.name },
      nextContact,
      contacts,
      referral,
      messages,
    };
    if (isMother) {
      view.clinic = { name: clinicName, phone: null };
      view.kinName = kinName;
      view.sharing = sharing;
    }
    return view;
  }

  /** When each stage happened: sent, received (first alert delivered), expected (acknowledged), arrived. */
  private async stageTimes(ref: { id: string; createdAt: Date; dispatchedAt: Date | null; acknowledgedAt: Date | null }) {
    const [firstAlert, arrived] = await Promise.all([
      this.prisma.notification.findFirst({ where: { referralId: ref.id, recipientLabel: 'Receiving desk', deliveryStatus: { in: ['SENT', 'DELIVERED'] } }, orderBy: { sentAt: 'asc' } }),
      this.prisma.auditEntry.findFirst({ where: { entity: 'referral', entityId: ref.id, action: 'referral.arrived' }, orderBy: { id: 'asc' } }),
    ]);
    return {
      sentAt: (ref.dispatchedAt ?? ref.createdAt).toISOString(),
      receivedAt: firstAlert?.sentAt?.toISOString() ?? null,
      expectedAt: ref.acknowledgedAt?.toISOString() ?? null,
      arrivedAt: arrived?.at.toISOString() ?? null,
    };
  }

  // ---------- actions ----------

  async setSharing(viewer: FamilyViewer, body: FamilySharingWire): Promise<FamilyViewWire> {
    if (viewer.role !== 'MOTHER') throw new ForbiddenException('Only the mother can change what is shared');
    await this.prisma.$transaction(async (tx) => {
      await tx.familySharing.upsert({ where: { motherId: viewer.motherId }, create: { motherId: viewer.motherId, ...body }, update: body });
      await this.audit.append(tx, {
        facilityId: viewer.facilityId,
        action: 'family.sharing',
        entity: 'mother',
        entityId: viewer.motherId,
        detail: { ...body },
      });
    });
    return this.me(viewer);
  }

  /** Stored as SELF-REPORTED (MH-9, APP-7). A symptom means "go now", without waiting for a reply (APP-4). */
  async report(viewer: FamilyViewer, body: FamilyReportRequest): Promise<FamilyReportResponse> {
    if (viewer.role !== 'MOTHER') throw new ForbiddenException('Only the mother can send a check-in');
    const seekCareNow = body.symptoms.length > 0;
    const existing = await this.prisma.selfReport.findUnique({ where: { idemKey: body.idemKey } });
    if (existing) {
      if (existing.motherId !== viewer.motherId) throw new ForbiddenException('Not your check-in');
      return { ok: true, seekCareNow: (existing.symptoms as unknown[]).length > 0 };
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.selfReport.create({
        data: {
          id: body.id,
          motherId: viewer.motherId,
          facilityId: viewer.facilityId,
          kind: body.kind,
          recovery: body.recovery,
          answers: body.answers,
          symptoms: body.symptoms,
          note: body.note ?? null,
          clientTime: new Date(body.clientTime),
          idemKey: body.idemKey,
        },
      });
      // Counts only: mood answers and symptoms stay out of the audit log.
      await this.audit.append(tx, {
        facilityId: viewer.facilityId,
        action: 'family.self_report',
        entity: 'self_report',
        entityId: body.id,
        detail: { kind: body.kind, symptoms: body.symptoms.length, by: 'MOTHER' },
      });
    });
    return { ok: true, seekCareNow };
  }

  /** "Tell my next of kin I need help": the clinic is always told; next of kin only with SMS consent. */
  async help(viewer: FamilyViewer, body: FamilyHelpRequest): Promise<FamilyHelpResponse> {
    if (viewer.role !== 'MOTHER') throw new ForbiddenException('Only the mother can ask for help');
    const existing = await this.prisma.selfReport.findUnique({ where: { idemKey: body.idemKey } });
    if (existing) {
      if (existing.motherId !== viewer.motherId) throw new ForbiddenException('Not your request');
      return { ok: true, told: existing.told as string[] };
    }
    return this.prisma.$transaction(async (tx) => {
      const m = await tx.mother.findUniqueOrThrow({
        where: { id: viewer.motherId },
        include: { nextOfKin: { include: { consents: { where: { purpose: 'SMS_KIN' }, orderBy: { grantedAt: 'desc' } } } } },
      });
      const facility = await tx.facility.findUniqueOrThrow({ where: { id: m.facilityId }, select: { name: true } });
      const staff = await tx.userFacilityRole.findMany({
        where: { facilityId: m.facilityId, role: { in: ['NURSING', 'CLINICAL'] } },
        select: { userId: true },
      });
      for (const s of new Set(staff.map((x) => x.userId))) {
        await this.notify.send(tx, {
          facilityId: m.facilityId,
          motherId: m.id,
          channel: 'PUSH',
          recipient: s,
          recipientLabel: 'Receiving desk',
          templateCode: 'FAMILY_HELP_CLINIC',
          body: TEMPLATES.familyHelpClinic(facility.name, m.code),
          idemKey: `${body.idemKey}:clinic:${s}`,
        });
      }
      const told = [facility.name];
      for (const k of m.nextOfKin) {
        const c = k.consents[0];
        const consented = !!c && c.granted && !c.revokedAt;
        await this.notify.send(tx, {
          facilityId: m.facilityId,
          motherId: m.id,
          channel: 'SMS',
          recipient: k.phone,
          recipientLabel: 'Next of kin',
          templateCode: 'FAMILY_HELP_KIN',
          body: TEMPLATES.familyHelpKin(facility.name, m.code),
          idemKey: `${body.idemKey}:kin:${k.id}`,
          ...(consented ? {} : { suppressedReason: 'No SMS consent recorded for this next of kin' }),
        });
        if (consented) told.push(k.name);
      }
      await tx.selfReport.create({
        data: {
          id: body.id,
          motherId: m.id,
          facilityId: m.facilityId,
          kind: 'HELP',
          told,
          clientTime: new Date(body.clientTime),
          idemKey: body.idemKey,
        },
      });
      await this.audit.append(tx, {
        facilityId: m.facilityId,
        action: 'family.help',
        entity: 'self_report',
        entityId: body.id,
        detail: { told: told.length, by: 'MOTHER' },
      });
      return { ok: true as const, told };
    });
  }
}

function hashCode(key: string, code: string): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('JWT_SECRET must be set');
  return createHmac('sha256', secret).update(`family-code:${key}:${code}`).digest('hex');
}

/**
 * The reason the mother reads, written by the server in plain words. The clinician's text is never
 * shown to her as is, and never reaches a next of kin at all.
 */
/**
 * What was measured at one visit, in plain words, for the mother's own screen. HIV and syphilis never appear (rule 9). Ranges are
 * judged by the clinic: a result that needs attention says "your clinic will review it", never a label like "high" or "risk".
 */
export function visitDetails(obs: { code: string; value: unknown; resultStatus: string }[]): { label: string; value: string }[] {
  const by = new Map(obs.map((o) => [o.code, o]));
  const rec = (code: string) => { const o = by.get(code); return o && o.resultStatus === 'RECORDED' && o.value != null ? String(o.value) : null; };
  const out: { label: string; value: string }[] = [];
  const sys = rec('BP_SYSTOLIC'); const dia = rec('BP_DIASTOLIC');
  if (sys && dia) out.push({ label: 'Blood pressure', value: `${sys}/${dia} mmHg` });
  if (rec('WEIGHT_KG')) out.push({ label: 'Weight', value: `${rec('WEIGHT_KG')} kg` });
  const hb = by.get('HB');
  if (hb) out.push({ label: 'Blood count (haemoglobin)', value: rec('HB') ? `${rec('HB')} g/dL` : 'Not checked yet. Your clinic will check it.' });
  if (rec('BLOOD_GLUCOSE')) out.push({ label: 'Blood sugar', value: `${rec('BLOOD_GLUCOSE')} mmol/L` });
  const protein = rec('URINE_PROTEIN');
  if (protein) out.push({ label: 'Protein in urine', value: protein === 'NEGATIVE' ? 'None found' : 'Your clinic will review this' });
  if (rec('TETANUS_DOSE')) out.push({ label: 'Tetanus vaccine', value: `Dose ${rec('TETANUS_DOSE')} given` });
  if (rec('IPTP_DOSE')) out.push({ label: 'Malaria prevention tablets', value: `Dose ${rec('IPTP_DOSE')} given` });
  if (rec('FETAL_HEART_RATE')) out.push({ label: "Baby's heartbeat", value: `${rec('FETAL_HEART_RATE')} beats a minute` });
  if (rec('FUNDAL_HEIGHT_CM')) out.push({ label: 'Womb size (measured over the tummy)', value: `${rec('FUNDAL_HEIGHT_CM')} cm` });
  return out;
}

/** UUIDv7 ids start with their creation time in milliseconds. */
function uuidv7Time(id: string): Date {
  const ms = parseInt(id.replace(/-/g, '').slice(0, 12), 16);
  return new Date(Number.isFinite(ms) ? ms : Date.now());
}

export function plainReason(reason: string): string {
  if (/\bhb\b|haemoglobin|hemoglobin|anaemi|anemi|blood count/i.test(reason)) return 'Your blood count needs checking at a bigger facility.';
  if (/\bbp\b|pressure|eclampsi/i.test(reason)) return 'Your blood pressure needs checking at a bigger facility.';
  return 'You need to be seen at a bigger facility.';
}

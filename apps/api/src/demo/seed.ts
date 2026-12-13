/**
 * Demo seed: SYNTHETIC DATA ONLY (SRS D7). Safe to re-run: it wipes and recreates.
 * 5 facilities, one account per role, 38 synthetic mothers at Kamwokya HC III with ANC history,
 * and Nakasero HC IV's escalation chain. Used by `pnpm db:seed` and POST /admin/demo/reset.
 *
 * Demo path (build plan): Prossy (KAM-001) opens Nakato Harriet (M-0001, ~15 weeks, due today, no Hb
 * yet), records a contact with Hb not performed -> MISSING_HB flag, refers her to Nakasero, the
 * ladder escalates every 15 s until Dr. Okello (NAK-001) acknowledges.
 */
import { hash } from '@node-rs/argon2';
import { OBSERVATION_UNITS, type ChainWire } from '@mama-care/shared';
import type { PrismaClient } from '@prisma/client';
import { uuidv7 } from 'uuidv7';
import { RiskService } from '../mothers/risk.service';
import { ANC_WEEKS } from '../mothers/schedule';

export const DEMO_PASSPHRASE = 'mamacare-demo'; // demo accounts only; never reuse for real users

const FACILITIES = [
  { code: 'UG-KAM-HC3', name: 'Kamwokya HC III', level: 'HC_III' },
  { code: 'UG-NAK-HC4', name: 'Nakasero HC IV', level: 'HC_IV' },
  { code: 'UG-KIS-HC2', name: 'Kisenyi HC II', level: 'HC_II' },
  { code: 'UG-MUK-HC4', name: 'Mukono HC IV', level: 'HC_IV' },
  { code: 'UG-MBA-RRH', name: 'Mbarara RRH', level: 'RRH' },
] as const;

const NAMED = ['Nakato Harriet', 'Amina Nakato', 'Grace Atim', 'Ruth Namusoke', 'Mary Akello', 'Esther Ninsiima',
  'Joan Nabirye', 'Fatuma Nansubuga', 'Beatrice Auma', 'Lydia Kemigisha', 'Agnes Nakitto', 'Stella Apio', 'Mercy Tumusiime'];
const FIRST = ['Sarah', 'Prossy', 'Juliet', 'Dorothy', 'Annet', 'Winnie', 'Harriet', 'Christine', 'Peace', 'Florence', 'Irene', 'Rebecca', 'Sylvia'];
const LAST = ['Nabukenya', 'Namatovu', 'Kiiza', 'Tusiime', 'Nalubega', 'Achieng', 'Mbabazi', 'Nantongo', 'Akol', 'Kyomuhendo'];
const VILLAGES = ['Bukoto', 'Kisenyi', 'Kamwokya', 'Mulago', 'Ntinda', 'Bwaise', 'Nakawa', 'Rubaga', 'Makindye', 'Kololo'];
const LANGS = ['en', 'lg', 'nyn'] as const;
const BLOOD = ['O+', 'A+', 'B+', 'AB+', 'O-'];
const DAY = 864e5;

/** UUID-shaped, stable across reseeds; matches uid("f", n) in apps/web/src/api/ids.ts. */
export const demoFacilityId = (n: number) => `01900066-0000-7000-8000-${String(n).padStart(12, '0')}`;

export async function seedDemo(prisma: PrismaClient): Promise<{ facilities: number; users: number; mothers: number }> {
  const now = new Date();
  // Wipe in dependency order so the seed is a one-click reset.
  await prisma.$transaction([
    prisma.familyCode.deleteMany(), prisma.familySharing.deleteMany(), prisma.selfReport.deleteMany(),
    prisma.notification.deleteMany(), prisma.escalationStep.deleteMany(), prisma.referralPayload.deleteMany(),
    prisma.referral.deleteMany(), prisma.newborn.deleteMany(), prisma.delivery.deleteMany(),
    prisma.screening.deleteMany(), prisma.observation.deleteMany(), prisma.riskFlag.deleteMany(),
    prisma.contact.deleteMany(), prisma.pregnancyEpisode.deleteMany(), prisma.consent.deleteMany(),
    prisma.nextOfKin.deleteMany(), prisma.mother.deleteMany(), prisma.auditEntry.deleteMany(),
    prisma.escalationChain.deleteMany(), prisma.device.deleteMany(), prisma.userFacilityRole.deleteMany(),
    prisma.user.deleteMany(), prisma.facility.deleteMany(),
  ]);

  const fac: Record<string, string> = {};
  for (const [i, f] of FACILITIES.entries()) {
    // Fixed ids, the same as the web app's facility list (apps/web/src/api/seed.ts), so a referral
    // picked from that list names a facility the server knows. Reseeding keeps them stable.
    const id = demoFacilityId(i + 1);
    fac[f.code] = id;
    await prisma.facility.create({ data: { id, mohFacilityCode: f.code, name: f.name, level: f.level } });
  }
  const KAM = fac['UG-KAM-HC3']!;
  const NAK = fac['UG-NAK-HC4']!;

  const passwordHash = await hash(DEMO_PASSPHRASE);
  let users = 0;
  const mkUser = async (staffId: string, name: string, phone: string, roles: [string, 'NURSING' | 'CLINICAL' | 'ADMIN'][]) => {
    const id = uuidv7();
    await prisma.user.create({ data: { id, staffId, name, phone, passwordHash } });
    for (const [code, role] of roles) await prisma.userFacilityRole.create({ data: { userId: id, facilityId: fac[code]!, role } });
    users++;
    return id;
  };
  const prossy = await mkUser('KAM-001', 'Prossy Namugga', '+256700100001', [['UG-KAM-HC3', 'NURSING']]);
  const okello = await mkUser('NAK-001', 'Dr. Okello', '+256700100002', [['UG-NAK-HC4', 'CLINICAL']]);
  const nakNurse = await mkUser('NAK-002', 'Sr. Namatovu', '+256700100003', [['UG-NAK-HC4', 'NURSING']]);
  const inCharge = await mkUser('NAK-003', 'Dr. Byarugaba (in-charge)', '+256700100004', [['UG-NAK-HC4', 'CLINICAL']]);
  const district = await mkUser('DHO-001', 'District fallback contact', '+256700100005', [['UG-NAK-HC4', 'ADMIN']]);
  // One receiving clinician at each other hospital, so any facility can receive, acknowledge and refer back.
  const mukono = await mkUser('MUK-001', 'Dr. Ssali', '+256700100006', [['UG-MUK-HC4', 'CLINICAL']]);
  const mbarara = await mkUser('MBA-001', 'Dr. Tumusiime', '+256700100007', [['UG-MBA-RRH', 'CLINICAL']]);
  await mkUser('ADM-001', 'Facility administrator', '+256700100009', [['UG-KAM-HC3', 'ADMIN'], ['UG-NAK-HC4', 'ADMIN'], ['UG-MUK-HC4', 'ADMIN'], ['UG-MBA-RRH', 'ADMIN']]);

  // Escalation chain as configuration (ADM-5): L1 at 0 s, then +15 s per level, repeat every 2 min.
  const chain: ChainWire = {
    facilityId: NAK,
    type: 'URGENT',
    levels: [
      { level: 1, label: 'On-duty clinician', place: 'Nakasero HC IV maternity', userIds: [okello], channels: ['PUSH', 'SMS'], offsetSeconds: 0 },
      { level: 2, label: 'Next contacts', place: 'Nakasero HC IV maternity', userIds: [nakNurse], channels: ['PUSH', 'SMS'], offsetSeconds: 15 },
      { level: 3, label: 'Facility in-charge', place: 'Nakasero HC IV', userIds: [inCharge], channels: ['PUSH', 'SMS'], offsetSeconds: 30 },
      { level: 4, label: 'District fallback', place: 'Kampala district', userIds: [district], channels: ['PUSH', 'SMS', 'CALL'], offsetSeconds: 45 },
    ],
    repeatEverySeconds: 120,
    acknowledgeBySms: true,
    widenRecipients: true,
    capPerRecipient: null,
  };
  await prisma.escalationChain.create({ data: { facilityId: NAK, type: 'URGENT', config: chain as unknown as object, updatedBy: district } });

  // Shorter chains elsewhere: the receiving clinician, then the district fallback.
  const simpleChain = async (code: string, place: string, first: string, firstLabel: string) => {
    const facilityId = fac[code]!;
    const c: ChainWire = {
      facilityId, type: 'URGENT',
      levels: [
        { level: 1, label: firstLabel, place, userIds: [first], channels: ['PUSH', 'SMS'], offsetSeconds: 0 },
        { level: 2, label: 'District fallback', place: 'District health office', userIds: [district], channels: ['PUSH', 'SMS', 'CALL'], offsetSeconds: 15 },
      ],
      repeatEverySeconds: 120, acknowledgeBySms: true, widenRecipients: true, capPerRecipient: null,
    };
    await prisma.escalationChain.create({ data: { facilityId, type: 'URGENT', config: c as unknown as object, updatedBy: district } });
  };
  await simpleChain('UG-MUK-HC4', 'Mukono HC IV maternity', mukono, 'On-duty clinician');
  await simpleChain('UG-MBA-RRH', 'Mbarara RRH maternity', mbarara, 'On-duty clinician');
  await simpleChain('UG-KAM-HC3', 'Kamwokya HC III', prossy, 'Antenatal nurse');

  // 38 synthetic mothers at Kamwokya HC III.
  const risk = new RiskService();
  const names = [...NAMED];
  for (let i = 0; names.length < 38; i++) names.push(`${FIRST[i % FIRST.length]} ${LAST[(i * 3) % LAST.length]}`);
  for (const [i, name] of names.entries()) {
    const motherId = uuidv7();
    const language = LANGS[i % 3]!;
    const t = new Date(now.getTime() - 120 * DAY);
    // Harriet (i = 0) is the demo mother: about 15 weeks, first contact done, next contact today.
    const edd = i === 0 ? new Date(now.getTime() + 175 * DAY) : new Date(now.getTime() + (20 + ((i * 11) % 200)) * DAY);
    const lmp = edd.getTime() - 280 * DAY;
    await prisma.$transaction(async (tx) => {
      await tx.mother.create({
        data: {
          id: motherId, facilityId: KAM, code: `M-${String(i + 1).padStart(4, '0')}`, name,
          // Synthetic identifiers only (CLAUDE.md rule 1): DEMO- prefixes can never be a real national ID.
          careId: `MC-${(0x4a00 + i * 37).toString(16).toUpperCase()}-${(0x1e20 + i * 911).toString(16).toUpperCase().padStart(4, '0')}`,
          nationalId: i % 3 === 0 ? `DEMO-NIN-${String(i + 1).padStart(4, '0')}` : null,
          ancCardNo: `KAM-ANC-${String(i + 1).padStart(4, '0')}`,
          village: VILLAGES[i % VILLAGES.length]!, estimatedAge: 18 + ((i * 7) % 20), phone: i === 0 ? '+256700000013' : i % 5 === 3 ? null : `+25677000${String(1000 + i)}`,
          languageCode: language, bloodGroup: i % 6 === 5 ? null : BLOOD[i % BLOOD.length]!, clientTime: t, idemKey: `seed-mother-${i}`,
        },
      });
      for (const [k, rel] of (['Spouse', 'Caretaker'] as const).entries()) {
        const kinId = uuidv7();
        await tx.nextOfKin.create({
          data: {
            id: kinId, motherId, facilityId: KAM, relationship: rel,
            // Harriet's spouse matches the web's demo family sign-in (+256 780 000 013).
            name: i === 0 && k === 0 ? 'Moses Nakato' : `${rel} of ${name.split(' ')[0]}`,
            phone: i === 0 && k === 0 ? '+256780000013' : `+25678000${String(1000 + i * 2 + k)}`, languageCode: language, clientTime: t, idemKey: `seed-kin-${i}-${k}`,
          },
        });
        // Some next of kin have no SMS consent, so the message log shows SUPPRESSED (MSG-10).
        await tx.consent.create({
          data: {
            id: uuidv7(), motherId, nextOfKinId: kinId, facilityId: KAM, purpose: 'SMS_KIN', granted: i % 4 !== 2,
            grantedAt: t, grantedBy: prossy, clientTime: t, idemKey: `seed-consent-${i}-kin-${k}`,
          },
        });
      }
      for (const purpose of ['STORE_DATA', 'SMS_MOTHER'] as const) {
        await tx.consent.create({
          data: { id: uuidv7(), motherId, facilityId: KAM, purpose, granted: true, grantedAt: t, grantedBy: prossy, clientTime: t, idemKey: `seed-consent-${i}-${purpose}` },
        });
      }
      const episodeId = uuidv7();
      await tx.pregnancyEpisode.create({
        data: {
          id: episodeId, motherId, facilityId: KAM, edd, gravida: 1 + (i % 4), para: i % 4,
          obstetricHistory: { previousCaesarean: i % 11 === 7, sickleCellDisease: i === 12 }, clientTime: t, idemKey: `seed-episode-${i}`,
        },
      });

      // ANC history: past contacts done with observations; the next one pending.
      const dates = ANC_WEEKS.map((w) => ({ week: w, at: new Date(lmp + w * 7 * DAY) }));
      const past = dates.filter((d) => d.at.getTime() < now.getTime() - DAY);
      const overdue = i % 7 === 3 && past.length > 1;
      let hbDone = false;
      for (const [j, d] of past.entries()) {
        const last = j === past.length - 1;
        if (overdue && last) {
          await tx.contact.create({ data: { id: uuidv7(), episodeId, facilityId: KAM, type: 'ANC', scheduledAt: d.at, clientTime: t, idemKey: `seed-contact-${i}-${j}` } });
          continue;
        }
        const contactId = uuidv7();
        await tx.contact.create({
          data: { id: contactId, episodeId, facilityId: KAM, type: 'ANC', scheduledAt: d.at, completedAt: d.at, clientTime: d.at, idemKey: `seed-contact-${i}-${j}` },
        });
        const hypertensive = i % 9 === 4 && last;
        const obs: { code: string; value: number | string | null; status: 'RECORDED' | 'NOT_PERFORMED' | 'PENDING' }[] = [
          { code: 'BP_SYSTOLIC', value: hypertensive ? 152 : 104 + ((i * 3 + j * 5) % 30), status: 'RECORDED' },
          { code: 'BP_DIASTOLIC', value: hypertensive ? 98 : 64 + ((i * 2 + j * 3) % 20), status: 'RECORDED' },
          { code: 'WEIGHT_KG', value: 54 + (i % 20) + j, status: 'RECORDED' },
        ];
        if (d.week >= 14 && !hbDone) {
          // Some mothers never had Hb done: MISSING_HB stays open (RISK-4).
          const missing = i % 6 === 4;
          obs.push({ code: 'HB', value: missing ? null : Math.round((10.2 + ((i * 7) % 30) / 10) * 10) / 10, status: missing ? 'NOT_PERFORMED' : 'RECORDED' });
          hbDone = !missing;
        } else if (i === 0) {
          obs.push({ code: 'HB', value: null, status: 'PENDING' });
        }
        // v2.4 tests: screening at the first contact, tetanus doses, and the baby's checks from 20 weeks.
        if (j === 0) {
          obs.push({ code: 'HIV', value: i === 9 ? 'POSITIVE' : 'NEGATIVE', status: 'RECORDED' });
          obs.push(i % 8 === 6 ? { code: 'SYPHILIS', value: null, status: 'PENDING' } : { code: 'SYPHILIS', value: 'NEGATIVE', status: 'RECORDED' });
          obs.push({ code: 'BLOOD_GLUCOSE', value: 4.4 + (i % 9) / 10, status: 'RECORDED' });
        }
        if (j < 2) obs.push({ code: 'TETANUS_DOSE', value: j + 1, status: 'RECORDED' });
        obs.push({ code: 'URINE_PROTEIN', value: hypertensive ? 'PLUS_2' : 'NEGATIVE', status: 'RECORDED' });
        if (d.week >= 20) {
          obs.push({ code: 'FETAL_HEART_RATE', value: 128 + ((i + j * 3) % 25), status: 'RECORDED' });
          obs.push({ code: 'FUNDAL_HEIGHT_CM', value: d.week - 1 + (i % 3), status: 'RECORDED' });
          obs.push({ code: 'IPTP_DOSE', value: past.filter((p) => p.week >= 20 && p.week <= d.week).length, status: 'RECORDED' });
        }
        for (const [k, o] of obs.entries()) {
          await tx.observation.create({
            data: {
              id: uuidv7(), contactId, facilityId: KAM, code: o.code, value: o.value === null ? null : String(o.value),
              unit: (OBSERVATION_UNITS as Record<string, string>)[o.code] ?? null, resultStatus: o.status,
              recordedBy: prossy, clientTime: d.at, idemKey: `seed-obs-${i}-${j}-${k}`,
            },
          });
        }
      }
      const upcoming = dates.find((d) => d.at.getTime() >= now.getTime() - DAY);
      if (upcoming && !overdue) {
        // Harriet and every fifth mother are due today.
        const at = i === 0 || i % 5 === 1 ? now : upcoming.at;
        await tx.contact.create({ data: { id: uuidv7(), episodeId, facilityId: KAM, type: 'ANC', scheduledAt: at, clientTime: t, idemKey: `seed-contact-${i}-next` } });
      }
      await risk.reevaluate(tx, episodeId, now);
    }, { timeout: 300_000, maxWait: 60_000 }); // remote databases (Neon, far away) can need minutes per mother
  }
  return { facilities: FACILITIES.length, users, mothers: names.length };
}

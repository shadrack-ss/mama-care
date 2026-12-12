/**
 * Demo seed: SYNTHETIC DATA ONLY (SRS D7). Safe to re-run: it wipes and recreates.
 * 5 facilities, one account per role, 38 synthetic mothers at Kamwokya HC III.
 */
import { hash } from '@node-rs/argon2';
import { PrismaClient } from '@prisma/client';
import { uuidv7 } from 'uuidv7';

const prisma = new PrismaClient();
const DEMO_PASSPHRASE = 'mamacare-demo'; // demo accounts only; never reuse for real users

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

const addDays = (d: number) => new Date(Date.now() + d * 864e5);

async function main() {
  // Wipe in dependency order so the seed is a one-click reset.
  await prisma.$transaction([
    prisma.notification.deleteMany(), prisma.escalationStep.deleteMany(), prisma.referralPayload.deleteMany(),
    prisma.referral.deleteMany(), prisma.newborn.deleteMany(), prisma.delivery.deleteMany(),
    prisma.screening.deleteMany(), prisma.observation.deleteMany(), prisma.riskFlag.deleteMany(),
    prisma.contact.deleteMany(), prisma.pregnancyEpisode.deleteMany(), prisma.consent.deleteMany(),
    prisma.nextOfKin.deleteMany(), prisma.mother.deleteMany(), prisma.auditEntry.deleteMany(),
    prisma.device.deleteMany(), prisma.userFacilityRole.deleteMany(), prisma.user.deleteMany(),
    prisma.facility.deleteMany(),
  ]);

  const fac: Record<string, string> = {};
  for (const f of FACILITIES) {
    const id = uuidv7();
    fac[f.code] = id;
    await prisma.facility.create({ data: { id, mohFacilityCode: f.code, name: f.name, level: f.level } });
  }
  const KAM = fac['UG-KAM-HC3']!, NAK = fac['UG-NAK-HC4']!;

  const passwordHash = await hash(DEMO_PASSPHRASE);
  const mkUser = async (staffId: string, name: string, phone: string, roles: [string, 'NURSING' | 'CLINICAL' | 'ADMIN'][]) => {
    const id = uuidv7();
    await prisma.user.create({ data: { id, staffId, name, phone, passwordHash } });
    for (const [code, role] of roles) {
      await prisma.userFacilityRole.create({ data: { userId: id, facilityId: fac[code]!, role } });
    }
    return id;
  };
  const prossy = await mkUser('KAM-001', 'Prossy Namugga', '+256700100001', [['UG-KAM-HC3', 'NURSING']]);
  const okello = await mkUser('NAK-001', 'Dr. Okello', '+256700100002', [['UG-NAK-HC4', 'CLINICAL']]);
  const nakNurse = await mkUser('NAK-002', 'Sr. Namatovu', '+256700100003', [['UG-NAK-HC4', 'NURSING']]);
  const inCharge = await mkUser('NAK-003', 'Dr. Byarugaba (in-charge)', '+256700100004', [['UG-NAK-HC4', 'CLINICAL']]);
  const district = await mkUser('DHO-001', 'District fallback contact', '+256700100005', [['UG-NAK-HC4', 'ADMIN']]);
  await mkUser('ADM-001', 'Facility administrator', '+256700100009', [['UG-KAM-HC3', 'ADMIN'], ['UG-NAK-HC4', 'ADMIN']]);

  // Escalation chain as configuration (ADM-5): L1 at 0 s, then +15 s per level.
  await prisma.facility.update({
    where: { id: NAK },
    data: {
      escalationChain: [
        { level: 1, offsetSeconds: 0, userIds: [okello] },
        { level: 2, offsetSeconds: 15, userIds: [nakNurse] },
        { level: 3, offsetSeconds: 30, userIds: [inCharge] },
        { level: 4, offsetSeconds: 45, userIds: [district] },
      ],
    },
  });

  // 38 synthetic mothers at Kamwokya HC III.
  const names = [...NAMED];
  for (let i = 0; names.length < 38; i++) names.push(`${FIRST[i % FIRST.length]} ${LAST[(i * 3) % LAST.length]}`);
  for (const [i, name] of names.entries()) {
    const motherId = uuidv7();
    const language = LANGS[i % 3]!;
    await prisma.mother.create({
      data: {
        id: motherId, facilityId: KAM, name, village: VILLAGES[i % VILLAGES.length]!,
        estimatedAge: 18 + ((i * 7) % 20), phone: `+25677000${String(1000 + i)}`, languageCode: language,
        clientTime: new Date(), idemKey: `seed-mother-${i}`,
      },
    });
    for (const [k, rel] of (['Spouse', 'Caretaker'] as const).entries()) {
      await prisma.nextOfKin.create({
        data: {
          id: uuidv7(), motherId, facilityId: KAM, relationship: rel, name: `${rel} of ${name.split(' ')[0]}`,
          phone: `+25678000${String(1000 + i * 2 + k)}`, languageCode: language,
          clientTime: new Date(), idemKey: `seed-kin-${i}-${k}`,
        },
      });
    }
    const episodeId = uuidv7();
    await prisma.pregnancyEpisode.create({
      data: {
        id: episodeId, motherId, facilityId: KAM, edd: addDays(20 + ((i * 11) % 200)), gravida: 1 + (i % 4), para: i % 4,
        obstetricHistory: {}, clientTime: new Date(), idemKey: `seed-episode-${i}`,
      },
    });
    for (const purpose of ['STORE_DATA', 'SMS_MOTHER'] as const) {
      await prisma.consent.create({
        data: {
          id: uuidv7(), motherId, facilityId: KAM, purpose, granted: true, grantedAt: new Date(), grantedBy: prossy,
          clientTime: new Date(), idemKey: `seed-consent-${i}-${purpose}`,
        },
      });
    }
  }
  console.log(`Seeded ${FACILITIES.length} facilities, 6 staff accounts, ${names.length} mothers (synthetic).`);
}

main().finally(() => prisma.$disconnect());

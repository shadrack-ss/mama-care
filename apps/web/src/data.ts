export const facilities = [
  { id: 1, name: "Kamwokya HC III", level: "HC III", location: "Kamwokya, Kampala" },
  { id: 2, name: "Kisenyi HC II", level: "HC II", location: "Kisenyi, Kampala" },
  { id: 3, name: "Nakasero HC IV", level: "HC IV", location: "Nakasero, Kampala" },
  { id: 4, name: "Mbarara RRH", level: "RRH", location: "Mbarara City" },
  { id: 5, name: "Kawempe RRH", level: "RRH", location: "Kawempe, Kampala" },
  { id: 6, name: "Mukono HC IV", level: "HC IV", location: "Mukono Town" },
];

export const mothers = [
  { id: 1, name: "Amina Nakato", age: 28, gravida: 3, anc: 4, edd: "18 Jun 2026", village: "Bukoto", risk: "high", bloodGroup: "O+", kin: "Sarah Nakato", phone: "+256 700 000 001", latestBp: "148/94", latestHb: "10.2 g/dL" },
  { id: 2, name: "Grace Atim", age: 24, gravida: 2, anc: 3, edd: "02 Jul 2026", village: "Kisenyi", risk: "medium", bloodGroup: "A+", kin: "Peter Okello", phone: "+256 700 000 002", latestBp: "132/84", latestHb: "Not performed" },
  { id: 3, name: "Ruth Namusoke", age: 31, gravida: 4, anc: 5, edd: "29 May 2026", village: "Kamwokya", risk: "low", bloodGroup: "B+", kin: "Ivan Ssemanda", phone: "+256 700 000 003", latestBp: "118/76", latestHb: "11.8 g/dL" },
  { id: 4, name: "Mary Akello", age: 19, gravida: 1, anc: 2, edd: "11 Aug 2026", village: "Mulago", risk: "high", bloodGroup: "O−", kin: "Jane Akello", phone: "+256 700 000 004", latestBp: "142/91", latestHb: "9.4 g/dL" },
  { id: 5, name: "Esther Ninsiima", age: 27, gravida: 2, anc: 4, edd: "22 Jun 2026", village: "Nyamitanga", risk: "low", bloodGroup: "AB+", kin: "Moses Byaruhanga", phone: "+256 700 000 005", latestBp: "120/80", latestHb: "12.1 g/dL" },
  { id: 6, name: "Joan Nabirye", age: 35, gravida: 5, anc: 6, edd: "15 May 2026", village: "Ntinda", risk: "medium", bloodGroup: "A−", kin: "David Nabirye", phone: "+256 700 000 006", latestBp: "136/88", latestHb: "10.8 g/dL" },
  { id: 7, name: "Fatuma Nansubuga", age: 22, gravida: 1, anc: 3, edd: "08 Jul 2026", village: "Bwaise", risk: "low", bloodGroup: "B+", kin: "Hassan Mugerwa", phone: "+256 700 000 007", latestBp: "116/72", latestHb: "11.4 g/dL" },
  { id: 8, name: "Beatrice Auma", age: 30, gravida: 3, anc: 4, edd: "01 Jun 2026", village: "Nakawa", risk: "high", bloodGroup: "O+", kin: "Daniel Ouma", phone: "+256 700 000 008", latestBp: "150/96", latestHb: "Not performed" },
  { id: 9, name: "Lydia Kemigisha", age: 26, gravida: 2, anc: 3, edd: "19 Jul 2026", village: "Rubaga", risk: "low", bloodGroup: "A+", kin: "John Asiimwe", phone: "+256 700 000 009", latestBp: "122/78", latestHb: "12.0 g/dL" },
  { id: 10, name: "Agnes Nakitto", age: 33, gravida: 4, anc: 5, edd: "25 May 2026", village: "Makindye", risk: "medium", bloodGroup: "B−", kin: "Paul Kato", phone: "+256 700 000 010", latestBp: "138/86", latestHb: "10.5 g/dL" },
  { id: 11, name: "Stella Apio", age: 21, gravida: 1, anc: 2, edd: "30 Aug 2026", village: "Kololo", risk: "low", bloodGroup: "O+", kin: "Rose Apio", phone: "+256 700 000 011", latestBp: "114/74", latestHb: "11.6 g/dL" },
  { id: 12, name: "Mercy Tumusiime", age: 29, gravida: 3, anc: 4, edd: "12 Jun 2026", village: "Mbuya", risk: "medium", bloodGroup: "AB+", kin: "Brian Tumusiime", phone: "+256 700 000 012", latestBp: "134/85", latestHb: "10.9 g/dL" },
];

export const ancContactHistory = Object.fromEntries(
  mothers.map((mother) => [
    mother.id,
    Array.from({ length: mother.anc }, (_, index) => {
      const [latestSystolic, latestDiastolic] = mother.latestBp.split("/").map(Number);
      const distanceFromLatest = mother.anc - (index + 1);
      return {
        contact: index + 1,
        summary: index + 1 === mother.anc ? "Latest clinical observations" : "Routine ANC review completed",
        bp: `${Math.max(100, latestSystolic - distanceFromLatest * 2)}/${Math.max(60, latestDiastolic - distanceFromLatest)}`,
        haemoglobin: mother.latestHb,
        facility: facilities[0].name,
      };
    }).reverse(),
  ]),
);

export const initialReferrals = [
  { id: 1, motherId: 1, fromFacilityId: 1, toFacilityId: 3, reason: "Pre-eclampsia suspected", urgency: "Urgent", status: "Escalating", sentAt: "09:42" },
  { id: 2, motherId: 4, fromFacilityId: 2, toFacilityId: 5, reason: "Prolonged labour", urgency: "Urgent", status: "Acknowledged", sentAt: "08:15" },
  { id: 3, motherId: 6, fromFacilityId: 1, toFacilityId: 6, reason: "Previous caesarean section", urgency: "Routine", status: "Arrived", sentAt: "Yesterday" },
  { id: 4, motherId: 8, fromFacilityId: 2, toFacilityId: 4, reason: "Severe anaemia review", urgency: "Routine", status: "Closed", sentAt: "12 Mar" },
];

export const smsMessages = {
  English: [
    "Mama Care: Your referral to {facility} has been sent. Please go now and take your card.",
    "Mama Care: The clinic has been warned. If you have bleeding or a bad headache, go to {facility} now.",
    "Mama Care: {kin}, please go with {mother} to {facility} now.",
  ],
  Luganda: [
    "Mama Care: Okusindikibwa kwo eri {facility} kukoleddwa. Genda kati ku ssawo lyo.",
    "Mama Care: Ddwaliro lilabuddwa. Bw'olina okuvaamu omusaayi oba omutwe ogw'amaanyi, genda e {facility} kati.",
    "Mama Care: {kin}, jjangu ne {mother} e {facility} kati.",
  ],
  Runyankole: [
    "Mama Care: Okurungyerwa kwawe ku {facility} kuhikire. Genda aha hati n'akaadi yawe.",
    "Mama Care: Ekiriniiko kimaziire kumanywa. Obaire oine omusaayi ogu ruhanga, genda ku {facility} aha hati.",
    "Mama Care: {kin}, genda na {mother} ku {facility} aha hati.",
  ],
};

export const pregnancySmsSchedule = [
  { id: 1, timing: "Today", title: "ANC appointment reminder", message: "Remember your next antenatal care appointment and carry your mother’s card." },
  { id: 2, timing: "At 28 weeks", title: "Pregnancy wellbeing check", message: "Seek care promptly for bleeding, severe headache, fever, or reduced baby movement." },
  { id: 3, timing: "At 36 weeks", title: "Birth preparation reminder", message: "Prepare transport, your clinic card, birth items, and your chosen birth companion." },
];

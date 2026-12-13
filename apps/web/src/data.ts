export const smsMessages = {
  English: [
    "MamaCare: Your referral to {facility} has been sent. Please go now and take your card.",
    "MamaCare: The clinic has been warned. If you have bleeding or a bad headache, go to {facility} now.",
    "MamaCare: {kin}, please go with {mother} to {facility} now.",
  ],
  Luganda: [
    "MamaCare: Okusindikibwa kwo eri {facility} kukoleddwa. Genda kati ku ssawo lyo.",
    "MamaCare: Ddwaliro lilabuddwa. Bw'olina okuvaamu omusaayi oba omutwe ogw'amaanyi, genda e {facility} kati.",
    "MamaCare: {kin}, jjangu ne {mother} e {facility} kati.",
  ],
  Runyankole: [
    "MamaCare: Okurungyerwa kwawe ku {facility} kuhikire. Genda aha hati n'akaadi yawe.",
    "MamaCare: Ekiriniiko kimaziire kumanywa. Obaire oine omusaayi ogu ruhanga, genda ku {facility} aha hati.",
    "MamaCare: {kin}, genda na {mother} ku {facility} aha hati.",
  ],
};

export const pregnancySmsSchedule = [
  { id: 1, timing: "Today", title: "ANC appointment reminder", message: "Remember your next antenatal care appointment and carry your mother’s card." },
  { id: 2, timing: "At 28 weeks", title: "Pregnancy wellbeing check", message: "Seek care promptly for bleeding, severe headache, fever, or reduced baby movement." },
  { id: 3, timing: "At 36 weeks", title: "Birth preparation reminder", message: "Prepare transport, your clinic card, birth items, and your chosen birth companion." },
];

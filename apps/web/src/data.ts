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

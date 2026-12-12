import { uid } from "./ids";

export const facilities = [
  { id: uid("f", 1), name: "Kamwokya HC III", level: "HC III", location: "Kamwokya, Kampala" },
  { id: uid("f", 2), name: "Nakasero HC IV", level: "HC IV", location: "Nakasero, Kampala" },
  { id: uid("f", 3), name: "Kisenyi HC II", level: "HC II", location: "Kisenyi, Kampala" },
  { id: uid("f", 4), name: "Mukono HC IV", level: "HC IV", location: "Mukono Town" },
  { id: uid("f", 5), name: "Mbarara RRH", level: "RRH", location: "Mbarara City" },
];

export const mothers = [
  { id: uid("m", 1), name: "Amina Nakato", age: 28, gravida: 3, anc: 4, edd: "18 Jun 2026", village: "Bukoto", risk: "high", bloodGroup: "O+", kin: "Sarah Nakato", phone: "+256 700 000 001", latestBp: "148/94", latestHb: "10.2 g/dL" },
  { id: uid("m", 2), name: "Grace Atim", age: 24, gravida: 2, anc: 3, edd: "02 Jul 2026", village: "Kisenyi", risk: "medium", bloodGroup: "A+", kin: "Peter Okello", phone: "+256 700 000 002", latestBp: "132/84", latestHb: "Not performed" },
  { id: uid("m", 3), name: "Ruth Namusoke", age: 31, gravida: 4, anc: 5, edd: "29 May 2026", village: "Kamwokya", risk: "low", bloodGroup: "B+", kin: "Ivan Ssemanda", phone: "+256 700 000 003", latestBp: "118/76", latestHb: "11.8 g/dL" },
  { id: uid("m", 4), name: "Mary Akello", age: 19, gravida: 1, anc: 2, edd: "11 Aug 2026", village: "Mulago", risk: "high", bloodGroup: "O−", kin: "Jane Akello", phone: "+256 700 000 004", latestBp: "142/91", latestHb: "9.4 g/dL" },
  { id: uid("m", 5), name: "Esther Ninsiima", age: 27, gravida: 2, anc: 4, edd: "22 Jun 2026", village: "Nyamitanga", risk: "low", bloodGroup: "AB+", kin: "Moses Byaruhanga", phone: "+256 700 000 005", latestBp: "120/80", latestHb: "12.1 g/dL" },
  { id: uid("m", 6), name: "Joan Nabirye", age: 35, gravida: 5, anc: 6, edd: "15 May 2026", village: "Ntinda", risk: "medium", bloodGroup: "A−", kin: "David Nabirye", phone: "+256 700 000 006", latestBp: "136/88", latestHb: "10.8 g/dL" },
  { id: uid("m", 7), name: "Fatuma Nansubuga", age: 22, gravida: 1, anc: 3, edd: "08 Jul 2026", village: "Bwaise", risk: "low", bloodGroup: "B+", kin: "Hassan Mugerwa", phone: "+256 700 000 007", latestBp: "116/72", latestHb: "11.4 g/dL" },
  { id: uid("m", 8), name: "Beatrice Auma", age: 30, gravida: 3, anc: 4, edd: "01 Jun 2026", village: "Nakawa", risk: "high", bloodGroup: "O+", kin: "Daniel Ouma", phone: "+256 700 000 008", latestBp: "150/96", latestHb: "Not performed" },
  { id: uid("m", 9), name: "Lydia Kemigisha", age: 26, gravida: 2, anc: 3, edd: "19 Jul 2026", village: "Rubaga", risk: "low", bloodGroup: "A+", kin: "John Asiimwe", phone: "+256 700 000 009", latestBp: "122/78", latestHb: "12.0 g/dL" },
  { id: uid("m", 10), name: "Agnes Nakitto", age: 33, gravida: 4, anc: 5, edd: "25 May 2026", village: "Makindye", risk: "medium", bloodGroup: "B−", kin: "Paul Kato", phone: "+256 700 000 010", latestBp: "138/86", latestHb: "10.5 g/dL" },
  { id: uid("m", 11), name: "Stella Apio", age: 21, gravida: 1, anc: 2, edd: "30 Aug 2026", village: "Kololo", risk: "low", bloodGroup: "O+", kin: "Rose Apio", phone: "+256 700 000 011", latestBp: "114/74", latestHb: "11.6 g/dL" },
  { id: uid("m", 12), name: "Mercy Tumusiime", age: 29, gravida: 3, anc: 4, edd: "12 Jun 2026", village: "Mbuya", risk: "medium", bloodGroup: "AB+", kin: "Brian Tumusiime", phone: "+256 700 000 012", latestBp: "134/85", latestHb: "10.9 g/dL" },
  { id: uid("m", 13), name: "Nakato Harriet", age: 26, gravida: 2, anc: 3, edd: "20 Jan 2027", village: "Kamwokya", risk: "low", bloodGroup: "O+", kin: "Moses Nakato", phone: "+256 700 000 013", latestBp: "118/76", latestHb: "11.9 g/dL" },
  { id: uid("m", 14), name: "Sarah Nabukenya", age: 19, gravida: 1, anc: 1, edd: "01 Feb 2027", village: "Bukoto", risk: "low", bloodGroup: "O+", kin: "Kin of Sarah", phone: "+256 700 000 014", latestBp: "112/72", latestHb: "11.5 g/dL" },
  { id: uid("m", 15), name: "Prossy Tusiime", age: 22, gravida: 2, anc: 2, edd: "06 Mar 2027", village: "Kisenyi", risk: "low", bloodGroup: "A+", kin: "Kin of Prossy", phone: "+256 700 000 015", latestBp: "116/75", latestHb: "12.0 g/dL" },
  { id: uid("m", 16), name: "Juliet Mbabazi", age: 25, gravida: 3, anc: 3, edd: "11 Apr 2027", village: "Kamwokya", risk: "medium", bloodGroup: "B+", kin: "Kin of Juliet", phone: "+256 700 000 016", latestBp: "120/78", latestHb: "10.6 g/dL" },
  { id: uid("m", 17), name: "Dorothy Kyomuhendo", age: 28, gravida: 4, anc: 4, edd: "16 May 2027", village: "Mulago", risk: "low", bloodGroup: "AB+", kin: "Kin of Dorothy", phone: "+256 700 000 017", latestBp: "124/81", latestHb: "11.1 g/dL" },
  { id: uid("m", 18), name: "Annet Kiiza", age: 31, gravida: 1, anc: 5, edd: "21 Jun 2027", village: "Ntinda", risk: "high", bloodGroup: "O−", kin: "Kin of Annet", phone: "+256 700 000 018", latestBp: "128/84", latestHb: "Not performed" },
  { id: uid("m", 19), name: "Winnie Achieng", age: 34, gravida: 2, anc: 6, edd: "26 Feb 2027", village: "Bwaise", risk: "low", bloodGroup: "O+", kin: "Kin of Winnie", phone: "+256 700 000 019", latestBp: "132/87", latestHb: "11.5 g/dL" },
  { id: uid("m", 20), name: "Harriet Akol", age: 20, gravida: 3, anc: 1, edd: "04 Mar 2027", village: "Nakawa", risk: "low", bloodGroup: "A+", kin: "Kin of Harriet", phone: "+256 700 000 020", latestBp: "136/90", latestHb: "12.0 g/dL" },
  { id: uid("m", 21), name: "Christine Namatovu", age: 23, gravida: 4, anc: 2, edd: "09 Apr 2027", village: "Rubaga", risk: "medium", bloodGroup: "B+", kin: "Kin of Christine", phone: "+256 700 000 021", latestBp: "140/93", latestHb: "10.6 g/dL" },
  { id: uid("m", 22), name: "Peace Nalubega", age: 26, gravida: 1, anc: 3, edd: "14 May 2027", village: "Makindye", risk: "low", bloodGroup: "AB+", kin: "Kin of Peace", phone: "+256 700 000 022", latestBp: "144/74", latestHb: "11.1 g/dL" },
  { id: uid("m", 23), name: "Florence Nantongo", age: 29, gravida: 2, anc: 4, edd: "19 Jun 2027", village: "Kololo", risk: "high", bloodGroup: "O−", kin: "Kin of Florence", phone: "+256 700 000 023", latestBp: "114/77", latestHb: "Not performed" },
  { id: uid("m", 24), name: "Irene Nabukenya", age: 32, gravida: 3, anc: 5, edd: "24 Feb 2027", village: "Bukoto", risk: "low", bloodGroup: "O+", kin: "Kin of Irene", phone: "+256 700 000 024", latestBp: "118/80", latestHb: "11.5 g/dL" },
  { id: uid("m", 25), name: "Rebecca Tusiime", age: 35, gravida: 4, anc: 6, edd: "02 Mar 2027", village: "Kisenyi", risk: "low", bloodGroup: "A+", kin: "Kin of Rebecca", phone: "+256 700 000 025", latestBp: "122/83", latestHb: "12.0 g/dL" },
  { id: uid("m", 26), name: "Sylvia Mbabazi", age: 21, gravida: 1, anc: 1, edd: "07 Apr 2027", village: "Kamwokya", risk: "medium", bloodGroup: "B+", kin: "Kin of Sylvia", phone: "+256 700 000 026", latestBp: "126/86", latestHb: "10.6 g/dL" },
  { id: uid("m", 27), name: "Sarah Kyomuhendo", age: 24, gravida: 2, anc: 2, edd: "12 May 2027", village: "Mulago", risk: "low", bloodGroup: "AB+", kin: "Kin of Sarah", phone: "+256 700 000 027", latestBp: "130/89", latestHb: "11.1 g/dL" },
  { id: uid("m", 28), name: "Prossy Kiiza", age: 27, gravida: 3, anc: 3, edd: "17 Jun 2027", village: "Ntinda", risk: "high", bloodGroup: "O−", kin: "Kin of Prossy", phone: "+256 700 000 028", latestBp: "134/92", latestHb: "Not performed" },
  { id: uid("m", 29), name: "Juliet Achieng", age: 30, gravida: 4, anc: 4, edd: "22 Feb 2027", village: "Bwaise", risk: "low", bloodGroup: "O+", kin: "Kin of Juliet", phone: "+256 700 000 029", latestBp: "138/73", latestHb: "11.5 g/dL" },
  { id: uid("m", 30), name: "Dorothy Akol", age: 33, gravida: 1, anc: 5, edd: "27 Mar 2027", village: "Nakawa", risk: "low", bloodGroup: "A+", kin: "Kin of Dorothy", phone: "+256 700 000 030", latestBp: "142/76", latestHb: "12.0 g/dL" },
  { id: uid("m", 31), name: "Annet Namatovu", age: 19, gravida: 2, anc: 6, edd: "05 Apr 2027", village: "Rubaga", risk: "medium", bloodGroup: "B+", kin: "Kin of Annet", phone: "+256 700 000 031", latestBp: "112/79", latestHb: "10.6 g/dL" },
  { id: uid("m", 32), name: "Winnie Nalubega", age: 22, gravida: 3, anc: 1, edd: "10 May 2027", village: "Makindye", risk: "low", bloodGroup: "AB+", kin: "Kin of Winnie", phone: "+256 700 000 032", latestBp: "116/82", latestHb: "11.1 g/dL" },
  { id: uid("m", 33), name: "Harriet Nantongo", age: 25, gravida: 4, anc: 2, edd: "15 Jun 2027", village: "Kololo", risk: "high", bloodGroup: "O−", kin: "Kin of Harriet", phone: "+256 700 000 033", latestBp: "120/85", latestHb: "Not performed" },
  { id: uid("m", 34), name: "Christine Nabukenya", age: 28, gravida: 1, anc: 3, edd: "20 Feb 2027", village: "Bukoto", risk: "low", bloodGroup: "O+", kin: "Kin of Christine", phone: "+256 700 000 034", latestBp: "124/88", latestHb: "11.5 g/dL" },
  { id: uid("m", 35), name: "Peace Tusiime", age: 31, gravida: 2, anc: 4, edd: "25 Mar 2027", village: "Kisenyi", risk: "low", bloodGroup: "A+", kin: "Kin of Peace", phone: "+256 700 000 035", latestBp: "128/91", latestHb: "12.0 g/dL" },
  { id: uid("m", 36), name: "Florence Mbabazi", age: 34, gravida: 3, anc: 5, edd: "03 Apr 2027", village: "Kamwokya", risk: "medium", bloodGroup: "B+", kin: "Kin of Florence", phone: "+256 700 000 036", latestBp: "132/72", latestHb: "10.6 g/dL" },
  { id: uid("m", 37), name: "Irene Kyomuhendo", age: 20, gravida: 4, anc: 6, edd: "08 May 2027", village: "Mulago", risk: "low", bloodGroup: "AB+", kin: "Kin of Irene", phone: "+256 700 000 037", latestBp: "136/75", latestHb: "11.1 g/dL" },
  { id: uid("m", 38), name: "Rebecca Kiiza", age: 23, gravida: 1, anc: 1, edd: "13 Jun 2027", village: "Ntinda", risk: "high", bloodGroup: "O−", kin: "Kin of Rebecca", phone: "+256 700 000 038", latestBp: "140/78", latestHb: "Not performed" },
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

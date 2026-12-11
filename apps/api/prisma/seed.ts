/**
 * Demo seed: SYNTHETIC DATA ONLY (SRS D7). Safe to re-run: it wipes and recreates.
 * The data lives in src/demo/seed.ts so POST /admin/demo/reset runs exactly the same seed.
 */
import 'reflect-metadata';
import { PrismaClient } from '@prisma/client';
import { seedDemo } from '../src/demo/seed';

const prisma = new PrismaClient();

seedDemo(prisma)
  .then((r) => console.log(`Seeded ${r.facilities} facilities, ${r.users} staff accounts, ${r.mothers} mothers (synthetic).`))
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());

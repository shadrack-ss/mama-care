export type { Prisma } from '@prisma/client';
export type { MotherWire } from '@mama-care/shared';

/** A Prisma interactive-transaction client. */
export type Tx = import('@prisma/client').Prisma.TransactionClient;

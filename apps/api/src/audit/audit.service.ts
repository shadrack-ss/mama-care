import { Injectable, Module } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';

export interface AuditInput {
  actorId?: string;
  deviceId?: string;
  facilityId?: string;
  action: string;
  entity: string;
  entityId?: string;
  /** Identifiers and field names only, never clinical content. */
  detail?: Prisma.InputJsonObject;
}

const GENESIS = '0'.repeat(64);

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Append to the hash-chained log inside the caller's transaction, so the entry
   * commits atomically with the change it describes (SDD 3.2). An advisory lock
   * serialises appends so the chain has a single order.
   */
  async append(tx: Prisma.TransactionClient, e: AuditInput): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(727001)`;
    const last = await tx.auditEntry.findFirst({ orderBy: { id: 'desc' }, select: { hash: true } });
    const prevHash = last?.hash ?? GENESIS;
    const at = new Date();
    const body = JSON.stringify({ at: at.toISOString(), ...e, prevHash });
    const hash = createHash('sha256').update(body).digest('hex');
    await tx.auditEntry.create({
      data: {
        at,
        actorId: e.actorId,
        deviceId: e.deviceId,
        facilityId: e.facilityId,
        action: e.action,
        entity: e.entity,
        entityId: e.entityId,
        detail: e.detail ?? {},
        prevHash,
        hash,
      },
    });
  }
}

@Module({ providers: [AuditService], exports: [AuditService] })
export class AuditModule {}

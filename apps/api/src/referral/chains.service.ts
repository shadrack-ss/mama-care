import { BadRequestException, Injectable } from '@nestjs/common';
import { DEFAULT_ESCALATION_CHAIN, DEFAULT_REPEAT_INTERVAL_SECONDS, type ChainWire } from '@mama-care/shared';
import { AuditService } from '../audit/audit.service';
import { requireRole, type AuthUser } from '../auth/current-user';
import type { Tx } from '../mothers/types';
import { PrismaService } from '../prisma/prisma.service';

export type ChainType = ChainWire['type'];

const LABELS: Record<string, string> = {
  ON_DUTY: 'On-duty clinician',
  NEXT_CONTACTS: 'Next contacts',
  IN_CHARGE: 'Facility in-charge',
  FALLBACK: 'District fallback',
};

/** Escalation chain per facility and type, as configuration (ADM-5). */
@Injectable()
export class ChainsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Stored chain, or the SDD default ladder with the facility's clinicians at level 1. */
  async get(facilityId: string, type: ChainType, db: Tx | PrismaService = this.prisma): Promise<ChainWire> {
    const row = await db.escalationChain.findUnique({ where: { facilityId_type: { facilityId, type } } });
    if (row) return row.config as unknown as ChainWire;
    const clinicians = await db.userFacilityRole.findMany({ where: { facilityId, role: 'CLINICAL' }, select: { userId: true } });
    const facility = await db.facility.findUniqueOrThrow({ where: { id: facilityId } });
    return {
      facilityId,
      type,
      levels: DEFAULT_ESCALATION_CHAIN.map((l) => ({
        level: l.level,
        label: LABELS[l.audience] ?? `Level ${l.level}`,
        place: facility.name,
        userIds: l.level === 1 ? clinicians.map((c) => c.userId) : [],
        channels: ['PUSH', 'SMS'] as ('PUSH' | 'SMS' | 'CALL')[],
        offsetSeconds: l.offsetSeconds,
      })),
      repeatEverySeconds: DEFAULT_REPEAT_INTERVAL_SECONDS,
      acknowledgeBySms: true,
      widenRecipients: true,
      capPerRecipient: null,
    };
  }

  /** The chain a referral of this urgency uses: ROUTINE has its own if configured, else URGENT. */
  async forReferral(tx: Tx, facilityId: string, urgency: 'ROUTINE' | 'URGENT' | 'EMERGENCY'): Promise<ChainWire> {
    if (urgency === 'ROUTINE') {
      const routine = await tx.escalationChain.findUnique({ where: { facilityId_type: { facilityId, type: 'ROUTINE' } } });
      if (routine) return routine.config as unknown as ChainWire;
    }
    return this.get(facilityId, 'URGENT', tx);
  }

  /** Saving versions the chain; running referrals keep the snapshot they started with. */
  async put(user: AuthUser, facilityId: string, type: ChainType, chain: ChainWire): Promise<ChainWire> {
    requireRole(user, facilityId, ['ADMIN']);
    if (chain.facilityId !== facilityId || chain.type !== type) {
      throw new BadRequestException('facilityId and type in the body must match the path');
    }
    const levels = [...chain.levels].sort((a, b) => a.level - b.level);
    for (let i = 1; i < levels.length; i++) {
      if (levels[i]!.offsetSeconds < levels[i - 1]!.offsetSeconds) throw new BadRequestException('Level offsets must not decrease');
    }
    const ids = [...new Set(levels.flatMap((l) => l.userIds))];
    const found = await this.prisma.user.count({ where: { id: { in: ids } } });
    if (found !== ids.length) throw new BadRequestException('Every userId must be an existing user');
    const config = { ...chain, levels } as unknown as object;
    await this.prisma.$transaction(async (tx) => {
      await tx.escalationChain.upsert({
        where: { facilityId_type: { facilityId, type } },
        create: { facilityId, type, config, updatedBy: user.id },
        update: { config, updatedBy: user.id, updatedAt: new Date(), version: { increment: 1 } },
      });
      await this.audit.append(tx, {
        actorId: user.id, facilityId, action: 'chain.update', entity: 'escalation_chain', entityId: `${facilityId}:${type}`,
        detail: { levels: levels.length, repeatEverySeconds: chain.repeatEverySeconds },
      });
    });
    return this.get(facilityId, type);
  }
}

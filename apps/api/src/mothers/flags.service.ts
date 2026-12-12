import { Injectable, NotFoundException } from '@nestjs/common';
import { DEFAULT_RULE_SET, type FlagDetailWire } from '@mama-care/shared';
import { AuditService } from '../audit/audit.service';
import { CARE_ROLES, requireRole, type AuthUser } from '../auth/current-user';
import { PrismaService } from '../prisma/prisma.service';

const t = DEFAULT_RULE_SET.thresholds;
/** Human-readable rule text for clinical review (RISK-7). Values come from the versioned rule set. */
const RULE_TEXT: Record<string, string> = {
  BP_HIGH: `Systolic ≥ ${t.systolicHigh} or diastolic ≥ ${t.diastolicHigh} mmHg`,
  BP_ELEVATED: `Systolic ≥ ${t.systolicElevated} or diastolic ≥ ${t.diastolicElevated} mmHg`,
  HB_LOW_SEVERE: `Haemoglobin below ${t.haemoglobinHighBelow} g/dL`,
  HB_LOW: `Haemoglobin below ${t.haemoglobinElevatedBelow} g/dL`,
  SICKLE_CELL: 'Known sickle cell disease',
  PREV_CAESAREAN: 'Previous caesarean section',
  PREV_STILLBIRTH_OR_NND: 'Previous stillbirth or neonatal death',
  AGE_EXTREME: `Maternal age below ${t.ageElevatedBelow} or ${t.ageElevatedFrom} and over`,
  HIGH_PARITY: `Parity ${t.highParityFrom} or more`,
  ...Object.fromEntries(
    DEFAULT_RULE_SET.requiredInvestigations.map((i) => [
      `MISSING_${i.code}`,
      `${i.label} result expected from ${i.dueFromWeek} weeks; a missing result stays an open risk until recorded`,
    ]),
  ),
};

function why(ruleCode: string, evidence: Record<string, unknown>): string {
  if (ruleCode.startsWith('MISSING_')) {
    const status = String(evidence.status ?? 'NO_ROW');
    const weeks = evidence.gestationalWeeks != null ? ` at ${evidence.gestationalWeeks} weeks` : '';
    return status === 'NO_ROW'
      ? `No result has been recorded${weeks}.`
      : `The latest result is ${status.toLowerCase().replace('_', ' ')}${weeks}.`;
  }
  const parts = Object.entries(evidence)
    .filter(([, v]) => v !== null && v !== undefined)
    .map(([k, v]) => `${k} ${v}`);
  return parts.length ? `Recorded ${parts.join(', ')}.` : 'Recorded in the obstetric history.';
}

@Injectable()
export class FlagsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private async load(user: AuthUser, id: string) {
    const f = await this.prisma.riskFlag.findUnique({ where: { id }, include: { episode: { include: { mother: true } } } });
    if (!f) throw new NotFoundException('Flag not found');
    requireRole(user, f.facilityId, CARE_ROLES);
    return f;
  }

  private async toWire(f: Awaited<ReturnType<FlagsService['load']>>): Promise<FlagDetailWire> {
    const ack = f.acknowledgedBy ? await this.prisma.user.findUnique({ where: { id: f.acknowledgedBy }, select: { name: true } }) : null;
    const lmp = f.episode.edd.getTime() - 280 * 864e5;
    const weeks = Math.floor((f.raisedAt.getTime() - lmp) / (7 * 864e5));
    return {
      id: f.id,
      motherId: f.episode.motherId,
      motherName: f.episode.mother.name,
      ruleCode: f.ruleCode,
      ruleVersion: f.ruleVersion,
      kind: f.kind as FlagDetailWire['kind'],
      severity: f.severity as FlagDetailWire['severity'],
      title: f.message,
      why: why(f.ruleCode, (f.evidence ?? {}) as Record<string, unknown>),
      ruleText: RULE_TEXT[f.ruleCode] ?? f.ruleCode,
      contextLabel: `Raised at ${weeks} weeks · rules ${f.ruleVersion} (provisional)`,
      raisedAt: f.raisedAt.toISOString(),
      status: f.status as FlagDetailWire['status'],
      ...(ack ? { acknowledgedBy: ack.name } : {}),
    };
  }

  async get(user: AuthUser, id: string): Promise<FlagDetailWire> {
    return this.toWire(await this.load(user, id));
  }

  /** Records that a clinician saw the flag. Informs only; never blocks a workflow (RISK-8). */
  async acknowledge(user: AuthUser, id: string): Promise<FlagDetailWire> {
    const f = await this.load(user, id);
    if (f.status === 'OPEN') {
      await this.prisma.$transaction(async (tx) => {
        await tx.riskFlag.update({
          where: { id },
          data: { status: 'ACKNOWLEDGED', acknowledgedBy: user.id, acknowledgedAt: new Date(), shownTo: { push: user.id } },
        });
        await this.audit.append(tx, { actorId: user.id, facilityId: f.facilityId, action: 'flag.acknowledge', entity: 'risk_flag', entityId: id });
      });
    }
    return this.get(user, id);
  }
}

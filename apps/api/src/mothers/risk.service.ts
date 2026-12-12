import { Injectable } from '@nestjs/common';
import { DEFAULT_RULE_SET, evaluate, type EpisodeSnapshot, type EvaluationResult } from '@mama-care/shared';
import { uuidv7 } from 'uuidv7';
import type { Tx } from './types';

/** Risk factors captured at registration, kept in pregnancy_episode.obstetric_history. */
export interface ObstetricHistory {
  previousCaesarean?: boolean;
  previousStillbirthOrNeonatalDeath?: boolean;
  sickleCellDisease?: boolean;
  multiples?: boolean;
  chronicHypertension?: boolean;
  other?: boolean;
}

/**
 * The server is the authority on flags (contract v2): after every clinical write it re-runs the
 * shared rule package on the whole episode and reconciles the stored flags. Flags inform only;
 * nothing here blocks or changes a workflow (RISK-8).
 */
@Injectable()
export class RiskService {
  async reevaluate(tx: Tx, episodeId: string, now = new Date()): Promise<EvaluationResult> {
    const ep = await tx.pregnancyEpisode.findUniqueOrThrow({
      where: { id: episodeId },
      include: {
        mother: true,
        contacts: { include: { observations: { where: { supersededBy: null } } } },
        riskFlags: { where: { status: { in: ['OPEN', 'ACKNOWLEDGED'] } } },
      },
    });
    const history = (ep.obstetricHistory ?? {}) as ObstetricHistory;
    const snapshot: EpisodeSnapshot = {
      edd: ep.edd.toISOString().slice(0, 10),
      motherDateOfBirth: ep.mother.dateOfBirth?.toISOString().slice(0, 10) ?? null,
      motherEstimatedAge: ep.mother.estimatedAge,
      gravida: ep.gravida,
      para: ep.para,
      previousCaesarean: !!history.previousCaesarean,
      previousStillbirthOrNeonatalDeath: !!history.previousStillbirthOrNeonatalDeath,
      sickleCellDisease: !!history.sickleCellDisease,
      observations: ep.contacts.flatMap((c) =>
        c.observations.map((o) => ({
          code: o.code,
          value: o.value == null || o.value === '' || Number.isNaN(Number(o.value)) ? null : Number(o.value),
          unit: o.unit ?? undefined,
          resultStatus: o.resultStatus,
          recordedAt: o.clientTime.toISOString(),
        })),
      ),
    };

    // A delivered or closed episode is no longer evaluated for antenatal rules.
    const result =
      ep.status === 'ACTIVE'
        ? evaluate(snapshot, now, DEFAULT_RULE_SET)
        : { ruleSetVersion: DEFAULT_RULE_SET.version, evaluatedAt: now.toISOString(), flags: [], riskLevel: 'NONE' as const };

    const raised = new Set(result.flags.map((f) => f.ruleCode));
    const open = new Map(ep.riskFlags.map((f) => [f.ruleCode, f]));

    for (const f of result.flags) {
      const existing = open.get(f.ruleCode);
      if (existing) {
        // Still firing: refresh the evidence and severity, keep status and who acknowledged it.
        await tx.riskFlag.update({
          where: { id: existing.id },
          data: { evidence: f.evidence as object, severity: f.severity, message: f.message, ruleVersion: f.ruleVersion },
        });
      } else {
        const id = uuidv7();
        await tx.riskFlag.create({
          data: {
            id,
            episodeId,
            facilityId: ep.facilityId,
            ruleCode: f.ruleCode,
            ruleVersion: f.ruleVersion,
            severity: f.severity,
            kind: f.kind,
            message: f.message,
            evidence: f.evidence as object,
            raisedAt: now,
            shownTo: [],
            idemKey: `flag:${id}`,
          },
        });
      }
    }
    for (const f of ep.riskFlags) {
      if (!raised.has(f.ruleCode)) {
        await tx.riskFlag.update({ where: { id: f.id }, data: { status: 'RESOLVED', resolvedAt: now } });
      }
    }
    if (ep.status === 'ACTIVE') {
      await tx.pregnancyEpisode.update({ where: { id: episodeId }, data: { riskLevel: result.riskLevel } });
    }
    return result;
  }
}

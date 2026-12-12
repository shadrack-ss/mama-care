import { useQueryClient } from "@tanstack/react-query";
import type { EntryResult, RuleFlag } from "@mama-care/shared";
import { useCallback, useEffect, useRef } from "react";
import { uuidv7 } from "uuidv7";
import { api, NetworkError, type CreateReferralInput, type ReferralDto, type Visit } from "../api";
import type { CloseRequest, RecordContactRequest, RecordDeliveryRequest, RecordObservationRequest, RegisterMotherRequest } from "@mama-care/shared";
import { decryptRecord } from "../lib/storage/crypto";
import { db, type OutboxRow } from "../lib/storage/db";
import { pushOutbox, saveWithOutbox } from "../lib/sync/outbox";
import { useApp } from "./app";

type Op =
  | { entity: "referral"; value: CreateReferralInput }
  | { entity: "referral_ack"; value: { id: string } }
  | { entity: "referral_arrive"; value: { id: string } }
  | { entity: "referral_close"; value: { id: string; req: CloseRequest } }
  | { entity: "visit"; value: { motherId: string; req: RecordContactRequest } }
  | { entity: "mother"; value: RegisterMotherRequest }
  | { entity: "observation"; value: { motherId: string; req: RecordObservationRequest } }
  | { entity: "delivery"; value: { motherId: string; req: RecordDeliveryRequest } }
  | { entity: "flag_ack"; value: { id: string } };

/**
 * Every write lands in the encrypted outbox first and is sent after; a screen never waits
 * on the network (SDD 5). Referral, acknowledgement and closure use the priority lane.
 */
export function useSync() {
  const { key, offline, membership } = useApp();
  const qc = useQueryClient();
  const running = useRef(false);

  const syncNow = useCallback(async () => {
    if (!key || offline || running.current) return;
    running.current = true;
    try {
      await pushOutbox(async (rows: OutboxRow[]) => {
        const results: EntryResult[] = [];
        for (const row of rows) {
          try {
            const v = await decryptRecord<Op["value"]>(key, row);
            switch (row.entity) {
              case "referral": await api.createReferral(v as CreateReferralInput); break;
              case "referral_ack": await api.acknowledge((v as { id: string }).id); break;
              case "referral_arrive": await api.arrive((v as { id: string }).id); break;
              case "referral_close": { const c = v as { id: string; req: CloseRequest }; await api.close(c.id, c.req); break; }
              case "observation": { const o = v as { motherId: string; req: RecordObservationRequest }; await api.recordObservation(o.motherId, o.req); break; }
              case "delivery": { const d = v as { motherId: string; req: RecordDeliveryRequest }; await api.recordDelivery(d.motherId, d.req); break; }
              case "flag_ack": await api.acknowledgeFlag((v as { id: string }).id); break;
              case "mother": await api.registerMother(v as RegisterMotherRequest); break;
              case "visit": { const x = v as { motherId: string; req: RecordContactRequest }; await api.saveVisit(x.motherId, x.req); break; }
            }
            results.push({ idemKey: row.idemKey, status: "accepted", syncSeq: 0 });
          } catch (e) {
            if (e instanceof NetworkError) throw e;
            results.push({ idemKey: row.idemKey, status: "rejected", reason: (e as Error).message });
          }
        }
        return results;
      });
    } catch (e) {
      if (!(e instanceof NetworkError)) throw e;
    } finally {
      running.current = false;
      void qc.invalidateQueries();
    }
  }, [key, offline, qc]);

  // Replay on reconnect, on app open and every few seconds while online.
  useEffect(() => {
    void syncNow();
    const t = window.setInterval(() => void syncNow(), 4000);
    return () => window.clearInterval(t);
  }, [syncNow]);

  const enqueue = useCallback(async (op: Op, id?: string) => {
    if (!key || !membership) throw new Error("Phone is locked");
    await saveWithOutbox(key, { entity: op.entity, id, facilityId: membership.facilityId, op: "create", value: op.value });
    await syncNow();
    void qc.invalidateQueries({ queryKey: ["pending"] });
  }, [key, membership, syncNow, qc]);

  return {
    syncNow,
    createReferral: (input: Omit<CreateReferralInput, "id" | "idemKey" | "createdAt">) => {
      const id = uuidv7();
      return enqueue({ entity: "referral", value: { ...input, id, idemKey: uuidv7(), createdAt: Date.now() } }, id).then(() => id);
    },
    acknowledge: (id: string) => enqueue({ entity: "referral_ack", value: { id } }),
    arrive: (id: string) => enqueue({ entity: "referral_arrive", value: { id } }),
    close: (id: string, req: CloseRequest) => enqueue({ entity: "referral_close", value: { id, req } }),
    recordObservation: (motherId: string, req: RecordObservationRequest) => enqueue({ entity: "observation", value: { motherId, req } }),
    recordDelivery: (motherId: string, req: RecordDeliveryRequest) => enqueue({ entity: "delivery", value: { motherId, req } }),
    acknowledgeFlag: (id: string) => enqueue({ entity: "flag_ack", value: { id } }),
    registerMother: (req: RegisterMotherRequest) => enqueue({ entity: "mother", value: req }, req.id),
    /** Observations only; the server computes the flags (the phone's own evaluation is advisory). */
    saveVisit: (motherId: string, observations: RecordContactRequest["observations"]) =>
      enqueue({ entity: "visit", value: { motherId, req: { id: uuidv7(), idemKey: uuidv7(), observations, clientTime: new Date().toISOString() } } }),
  };
}

/** Referrals still in the phone's outbox, shown as "Not yet sent" (REF-6). */
export async function loadPendingReferrals(key: CryptoKey): Promise<ReferralDto[]> {
  const rows = await db.outbox.where("entity").equals("referral").toArray();
  const out: ReferralDto[] = [];
  for (const r of rows) {
    const v = await decryptRecord<CreateReferralInput>(key, r);
    out.push({
      id: v.id, motherId: v.motherId, motherName: "Mother", motherAge: 0, fromFacilityId: v.fromFacilityId, toFacilityId: v.toFacilityId,
      reason: v.reason, urgency: v.urgency, state: "QUEUED", referenceCode: "------",
      dispatchedAt: v.createdAt, level: null, cycle: 0, nextDueAt: null, notYetSent: true,
    });
  }
  return out;
}

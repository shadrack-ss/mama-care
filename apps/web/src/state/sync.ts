import { useQueryClient } from "@tanstack/react-query";
import type { DataKey } from "../lib/storage/crypto";
import type { EntryResult, RuleFlag } from "@mama-care/shared";
import { useCallback, useEffect, useRef } from "react";
import { uuidv7 } from "uuidv7";
import { api, NetworkError, type CreateReferralInput, type ReferralDto, type Visit } from "../api";
import type { CloseRequest, RecordContactRequest, RecordDeliveryRequest, RecordObservationRequest, RegisterMotherRequest } from "@mama-care/shared";
import { decryptRecord, encryptRecord } from "../lib/storage/crypto";
import { db, type OutboxRow } from "../lib/storage/db";
import { pushOutbox, saveWithOutbox } from "../lib/sync/outbox";
import { useApp } from "./app";

type Op =
  | { entity: "referral"; value: CreateReferralInput }
  | { entity: "referral_ack"; value: { id: string } }
  | { entity: "referral_arrive"; value: { id: string } }
  | { entity: "referral_close"; value: { id: string; req: CloseRequest } }
  | { entity: "referral_cancel"; value: { id: string; reason?: string } }
  | { entity: "referral_amend"; value: { id: string; reason: string } }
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
      await db.meta.put({ key: "lastSyncAttemptAt", value: Date.now() });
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
              case "referral_cancel": { const c = v as { id: string; reason?: string }; await api.cancelReferral(c.id, c.reason); break; }
              case "referral_amend": { const c = v as { id: string; reason: string }; await api.amendReferral(c.id, c.reason); break; }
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
      await db.meta.put({ key: "lastSyncedAt", value: Date.now() });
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
    /** For a referral already on the server. One that is still in this phone's outbox is handled by `discardPendingReferral`. */
    cancelReferral: (id: string, reason?: string) => enqueue({ entity: "referral_cancel", value: { id, ...(reason ? { reason } : {}) } }),
    amendReferral: (id: string, reason: string) => enqueue({ entity: "referral_amend", value: { id, reason } }),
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
export async function loadPendingReferrals(key: DataKey): Promise<ReferralDto[]> {
  const rows = await db.outbox.where("entity").equals("referral").toArray();
  const out: ReferralDto[] = [];
  for (const r of rows) {
    const v = await decryptRecord<CreateReferralInput>(key, r);
    out.push({
      id: v.id, motherId: v.motherId, motherName: "Mother", motherAge: 0, fromFacilityId: v.fromFacilityId, toFacilityId: v.toFacilityId,
      reason: v.reason, urgency: v.urgency, reportBy: v.reportBy, state: "QUEUED", referenceCode: "------",
      dispatchedAt: v.createdAt, level: null, cycle: 0, nextDueAt: null, notYetSent: true, sendError: r.lastError,
    });
  }
  return out;
}


export interface OutboxItem { id: string; label: string; sub: string; sent: boolean; seq?: number; error?: string; at?: string }

/** Outbox rows and recently sent items for the sync centre (Figma D5). Decrypted on the phone only. */
/**
 * Remove one entry the SERVER refused (it has a recorded reason). Entries still waiting for the
 * network can't be removed here: they are the offline guarantee.
 */
export async function discardRefused(seq: number): Promise<void> {
  const row = await db.outbox.get(seq);
  if (!row?.lastError) return;
  await db.transaction("rw", db.outbox, db.records, async () => {
    await db.outbox.delete(seq);
    await db.records.update(row.entityId, { syncState: "NEEDS_ATTENTION" });
  });
}

export async function loadOutbox(key: DataKey, nameOf: (motherId: string) => string): Promise<OutboxItem[]> {
  type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const describe = (entity: string, v: Any): { label: string; sub: string } => {
    switch (entity) {
      case "referral": return { label: `Referral · ${nameOf(v.motherId)}`, sub: `${v.urgency === "ROUTINE" ? "Routine" : "Urgent"} · priority lane` };
      case "visit": return { label: `ANC visit · ${nameOf(v.motherId)}`, sub: "Observations" };
      case "mother": return { label: `Registration · ${v.name ?? "Mother"}`, sub: "New mother" };
      case "referral_ack": return { label: "Acknowledge referral", sub: "Priority lane" };
      case "referral_arrive": return { label: "Mark arrived", sub: "Priority lane" };
      case "referral_close": return { label: "Close referral", sub: "Priority lane" };
      case "referral_cancel": return { label: "Cancel referral", sub: "Priority lane" };
      case "referral_amend": return { label: "Edit referral", sub: "Priority lane" };
      case "observation": return { label: `Result · ${nameOf(v.motherId)}`, sub: "Haemoglobin" };
      case "delivery": return { label: `Delivery · ${nameOf(v.motherId)}`, sub: "Delivery record" };
      default: return { label: "Flag acknowledged", sub: "" };
    }
  };
  const pending = await db.outbox.orderBy("seq").toArray();
  const out: OutboxItem[] = [];
  for (const r of pending) out.push({ id: `o${r.seq}`, seq: r.seq, error: r.lastError, at: r.clientTime, ...describe(r.entity, await decryptRecord<Any>(key, r)), sent: false });
  const sent = (await db.records.where("syncState").equals("ACCEPTED").toArray()).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 3);
  for (const r of sent) {
    try { out.push({ id: r.id, ...describe(r.entity, await decryptRecord<Any>(key, r)), sent: true }); } catch { /* skip unreadable */ }
  }
  return out;
}


/**
 * A referral that is still only on this phone (never accepted by the server) can be withdrawn without a trace:
 * nobody was alerted, so nobody needs telling. Removes its outbox entry and its saved copy together.
 */
export async function discardPendingReferral(id: string): Promise<void> {
  await db.transaction("rw", db.outbox, db.records, async () => {
    await db.outbox.where("entityId").equals(id).and((r) => r.entity === "referral").delete();
    await db.records.delete(id);
  });
}

/**
 * Edit a referral that is still in the outbox (typically one the server refused, such as a wrong destination).
 * The entry is re-encrypted in place, keeps its place in the queue, and the old refusal is cleared so it is tried again.
 */
export async function updatePendingReferral(
  key: DataKey,
  id: string,
  patch: Partial<Pick<CreateReferralInput, "toFacilityId" | "reason" | "urgency">>,
): Promise<void> {
  const row = await db.outbox.where("entityId").equals(id).and((r) => r.entity === "referral").first();
  if (!row) throw new Error("This referral has already reached the server. Use Edit reason on the referral instead.");
  const current = await decryptRecord<CreateReferralInput>(key, row);
  const sealed = await encryptRecord(key, { ...current, ...patch });
  await db.transaction("rw", db.outbox, db.records, async () => {
    await db.outbox.update(row.seq!, { iv: sealed.iv, ct: sealed.ct, lastError: undefined, attempts: 0 });
    await db.records.update(id, { iv: sealed.iv, ct: sealed.ct, syncState: "SAVED_LOCAL", updatedAt: Date.now() });
  });
}

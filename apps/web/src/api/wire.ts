import type { MessageWire, MotherWire, ReferralWire, RuleFlag, SessionWire } from "@mama-care/shared";
import type { Api, CreateReferralInput, ReferralDto, Visit } from "./types";

/**
 * What a server (the real API or the mock) must provide: exactly the contract's JSON.
 * `adaptApi` turns it into the UI's `Api` (epoch times). A future `httpApi` implements
 * `WireApi` with fetch; screens never change.
 */
export interface WireApi {
  login(req: { identifier: string; passphrase: string }): Promise<SessionWire>;
  listMothers(): Promise<MotherWire[]>;
  listReferrals(): Promise<ReferralWire[]>;
  createReferral(req: {
    id: string; idemKey: string; motherId: string; fromFacilityId: string; toFacilityId: string;
    reason: string; urgency: ReferralWire["urgency"]; createdAt: string;
  }): Promise<ReferralWire>;
  acknowledge(id: string, req: { actorName: string }): Promise<ReferralWire>;
  arrive(id: string): Promise<ReferralWire>;
  close(id: string, req: { reason: string }): Promise<ReferralWire>;
  saveVisit(motherId: string, req: { visit: Visit; flags: RuleFlag[] }): Promise<MotherWire>;
  listMessages(motherId: string): Promise<MessageWire[]>;
  resetDemo(): Promise<void>;
}

const ms = (iso: string) => Date.parse(iso);

export function referralFromWire(r: ReferralWire): ReferralDto {
  return {
    ...r,
    dispatchedAt: ms(r.dispatchedAt),
    acknowledgedAt: r.acknowledgedAt ? ms(r.acknowledgedAt) : undefined,
    nextDueAt: r.nextDueAt ? ms(r.nextDueAt) : null,
  };
}

export function adaptApi(w: WireApi): Api {
  return {
    login: (identifier, passphrase) => w.login({ identifier, passphrase }),
    listMothers: () => w.listMothers(),
    listReferrals: async () => (await w.listReferrals()).map(referralFromWire),
    createReferral: async (i: CreateReferralInput) =>
      referralFromWire(await w.createReferral({ ...i, createdAt: new Date(i.createdAt).toISOString() })),
    acknowledge: async (id, actorName) => referralFromWire(await w.acknowledge(id, { actorName })),
    arrive: async (id) => referralFromWire(await w.arrive(id)),
    close: async (id, reason) => referralFromWire(await w.close(id, { reason })),
    saveVisit: (motherId, visit, flags) => w.saveVisit(motherId, { visit, flags }),
    listMessages: (motherId) => w.listMessages(motherId),
    resetDemo: () => w.resetDemo(),
  };
}

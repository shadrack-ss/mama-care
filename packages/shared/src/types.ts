export type Role = 'NURSING' | 'CLINICAL' | 'ADMIN';
export type Urgency = 'ROUTINE' | 'URGENT' | 'EMERGENCY';
export type Channel = 'PUSH' | 'SMS';
export type ConsentPurpose = 'STORE_DATA' | 'SMS_MOTHER' | 'SMS_KIN';
export type ResultStatus = 'RECORDED' | 'PENDING' | 'NOT_PERFORMED';

/** Four on-screen sync states; a referral adds a fifth (SDD 5.5, REF-6). */
export type SyncState = 'SAVED_LOCAL' | 'SENDING' | 'ACCEPTED' | 'NEEDS_ATTENTION';
export type ReferralSyncState = SyncState | 'NOT_YET_SENT';

/** Outbox entry shared by the PWA and the sync endpoint (SDD 5.1-5.2). */
export interface OutboxEntry {
  /** Client idempotency key; a retried push never creates a duplicate. */
  idemKey: string;
  entity: string;
  entityId: string;
  op: 'create' | 'update' | 'event';
  payload: unknown;
  clientTime: string;
  deviceId: string;
  /** Referral, acknowledgement and escalation closure go first. */
  priority: boolean;
}

export type EntryResult =
  | { idemKey: string; status: 'accepted'; syncSeq: number }
  | { idemKey: string; status: 'rejected'; reason: string }
  | { idemKey: string; status: 'conflicted'; reason: string };

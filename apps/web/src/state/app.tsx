import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { DataKey } from "../lib/storage/crypto";
import { api, NetworkError, type Membership, type Session } from "../api";
import { setNetwork } from "../api/mock";
import { createWrappedKey, unlock as unwrapKey } from "../lib/storage/crypto";
import { META, db, getWrappedKey } from "../lib/storage/db";
import { requestPersistentStorage } from "../lib/storage/persist";

/** Auto-lock after idle time (build plan: 5 minutes). Unsynced data stays safely on the phone. */
export const IDLE_LOCK_MS = 5 * 60 * 1000;

interface AppState {
  session: Session | null;
  membership: Membership | null;
  setFacility: (facilityId: string) => void;
  /** True when the session has several facilities and none was chosen yet (Figma A4). */
  needsFacility: boolean;
  /** True while the device is awaiting administrator approval (Figma A3). */
  devicePending: boolean;
  approveDevice: () => void;
  /** Data key, in memory only while unlocked (SDD 8.2). */
  key: DataKey | null;
  locked: boolean;
  /** True when the device is offline or the demo "simulate offline" switch is on. */
  offline: boolean;
  simulatedOffline: boolean;
  setSimulatedOffline: (v: boolean) => void;
  signIn: (identifier: string, passphrase: string) => Promise<void>;
  unlock: (passphrase: string) => Promise<void>;
  signOut: () => void;
}

const Ctx = createContext<AppState | null>(null);
export const useApp = () => {
  const v = useContext(Ctx);
  if (!v) throw new Error("useApp outside AppProvider");
  return v;
};

export function AppProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [facilityId, setFacilityId] = useState<string | null>(null);
  const [key, setKey] = useState<DataKey | null>(null);
  const [locked, setLocked] = useState(false);
  const [facilityChosen, setFacilityChosen] = useState(true);
  const [deviceApproved, setDeviceApproved] = useState(true);
  const [online, setOnline] = useState(navigator.onLine);
  const [simulatedOffline, setSimulatedOffline] = useState(false);
  const idle = useRef<number | undefined>(undefined);

  const offline = !online || simulatedOffline;
  useEffect(() => { setNetwork(!offline); }, [offline]);

  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false);
    window.addEventListener("online", on); window.addEventListener("offline", off);
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", off); };
  }, []);

  // Idle lock: clear the data key from memory; the unlock screen needs the passphrase again.
  useEffect(() => {
    if (!key) return;
    const reset = () => {
      window.clearTimeout(idle.current);
      idle.current = window.setTimeout(() => { setKey(null); setLocked(true); }, IDLE_LOCK_MS);
    };
    reset();
    const events = ["pointerdown", "keydown", "touchstart"] as const;
    events.forEach((e) => window.addEventListener(e, reset));
    return () => { window.clearTimeout(idle.current); events.forEach((e) => window.removeEventListener(e, reset)); };
  }, [key]);

  const openLocalStore = useCallback(async (passphrase: string) => {
    const wrapped = await getWrappedKey();
    if (wrapped) {
      try { return await unwrapKey(passphrase, wrapped); }
      catch { throw new Error("Passphrase does not match the one set on this phone"); }
    }
    const created = await createWrappedKey(passphrase);
    await db.meta.put({ key: META.wrappedKey, value: created.wrapped });
    await requestPersistentStorage();
    return created.dataKey;
  }, []);

  const signIn = useCallback(async (identifier: string, passphrase: string) => {
    let s: Session;
    try {
      s = await api.login(identifier, passphrase);
      await db.meta.put({ key: META.session, value: s });
    } catch (e) {
      // A provisioned phone can unlock without a connection (SRS 5.4).
      const cached = (await db.meta.get(META.session))?.value as Session | undefined;
      if (e instanceof NetworkError && cached && cached.user.staffId.toLowerCase() === identifier.toLowerCase()) s = cached;
      else throw e;
    }
    const k = await openLocalStore(passphrase);
    setSession(s); setFacilityId(s.memberships[0]?.facilityId ?? null); setKey(k); setLocked(false);
    setFacilityChosen(s.memberships.length === 1); setDeviceApproved(s.device?.status !== "PENDING");
  }, [openLocalStore]);

  const unlock = useCallback(async (passphrase: string) => {
    setKey(await openLocalStore(passphrase)); setLocked(false);
  }, [openLocalStore]);

  const signOut = useCallback(() => { setKey(null); setSession(null); setFacilityId(null); setLocked(false); }, []);

  const membership = session?.memberships.find((m) => m.facilityId === facilityId) ?? session?.memberships[0] ?? null;

  const value = useMemo<AppState>(() => ({
    session, membership, setFacility: (f: string) => { setFacilityId(f); setFacilityChosen(true); },
    needsFacility: !!session && !facilityChosen, devicePending: !!session && !deviceApproved, approveDevice: () => setDeviceApproved(true), key, locked, offline, simulatedOffline,
    setSimulatedOffline, signIn, unlock, signOut,
  }), [session, membership, key, locked, offline, simulatedOffline, signIn, unlock, signOut, facilityChosen, deviceApproved]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

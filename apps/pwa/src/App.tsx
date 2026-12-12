import { useEffect, useState } from 'react';
import { evaluate } from '@mama-care/risk-engine';
import { MIN_PASSPHRASE_LENGTH, createWrappedKey, unlock } from './storage/crypto';
import { META, db, getWrappedKey } from './storage/db';
import { requestPersistentStorage } from './storage/persist';
import { oldestUnsentReferralAge } from './sync/outbox';

function formatAge(ms: number) {
  const s = Math.floor(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)} min ${s % 60}s`;
}

/** Pinned on every screen while any referral is unsent (REF-6, REF-15). */
function UnsentReferralBanner() {
  const [age, setAge] = useState<number | null>(null);
  useEffect(() => {
    const t = setInterval(() => void oldestUnsentReferralAge().then(setAge), 1000);
    return () => clearInterval(t);
  }, []);
  if (age === null) return null;
  return (
    <div role="alert" className="banner banner-danger">
      Referral NOT YET SENT — waiting for a connection ({formatAge(age)}). Call the receiving facility.
    </div>
  );
}

function Unlock({ onUnlocked }: { onUnlocked: (k: CryptoKey) => void }) {
  const [wrapped, setWrapped] = useState<Awaited<ReturnType<typeof getWrappedKey>> | null>(null);
  const [pass, setPass] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => {
    void getWrappedKey().then((w) => setWrapped(w ?? null));
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    try {
      if (wrapped) {
        onUnlocked(await unlock(pass, wrapped));
      } else {
        const { dataKey, wrapped: w } = await createWrappedKey(pass);
        await db.meta.put({ key: META.wrappedKey, value: w });
        await requestPersistentStorage();
        onUnlocked(dataKey);
      }
    } catch {
      setErr(wrapped ? 'Wrong passphrase' : `Use at least ${MIN_PASSPHRASE_LENGTH} characters`);
    }
  }

  return (
    <form onSubmit={submit} className="card">
      <h1>Mama Care</h1>
      <p>{wrapped ? 'Enter your passphrase to unlock.' : 'Choose a passphrase to protect data on this phone.'}</p>
      <input
        type="password"
        autoComplete="current-password"
        value={pass}
        onChange={(e) => setPass(e.target.value)}
        aria-label="Passphrase"
      />
      {err && <p role="alert">{err}</p>}
      <button type="submit">{wrapped ? 'Unlock' : 'Create passphrase'}</button>
    </form>
  );
}

export function App() {
  const [key, setKey] = useState<CryptoKey | null>(null);
  const [online, setOnline] = useState(navigator.onLine);

  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);

  // Smoke check that the shared risk engine runs on the device (RISK-9).
  const demo = evaluate({ edd: new Date(Date.now() + 20 * 7 * 864e5).toISOString(), observations: [] });

  return (
    <>
      <UnsentReferralBanner />
      <header className="topbar">
        Mama Care <span className="muted">{online ? 'online' : 'offline'}</span>
      </header>
      <main>
        {!key ? (
          <Unlock onUnlocked={setKey} />
        ) : (
          <section className="card">
            <h2>Unlocked</h2>
            <p>Registration, ANC, risk flags, delivery, PNC and referral screens are the next build steps.</p>
            <p className="muted">Risk engine {demo.ruleSetVersion}: {demo.flags.length} flag(s) on an empty episode.</p>
            <button onClick={() => setKey(null)}>Lock</button>
          </section>
        )}
      </main>
    </>
  );
}

import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { api } from "../api";
import { useApp } from "../state/app";
import { Icon } from "./Icon";

/** One-tap demo sign-in for reviewers. Build with VITE_DEMO_LOGIN=false before any real data is used. */
const DEMO_LOGIN = import.meta.env.VITE_DEMO_LOGIN !== "false";
const DEMO_PASSPHRASE = "mamacare-demo";
const DEMO = [
  { id: "KAM-001", name: "Prossy", role: "Nurse", kind: "nurse", place: "Kamwokya HC III" },
  { id: "NAK-001", name: "Dr. Okello", role: "Hospital doctor", kind: "doctor", place: "Nakasero HC IV" },
  { id: "MUK-001", name: "Dr. Ssali", role: "Hospital doctor", kind: "doctor", place: "Mukono HC IV" },
  { id: "ADM-001", name: "Admin", role: "Facility admin", kind: "admin", place: "All facilities" },
] as const;

/** A faint heartbeat line that draws itself slowly across the brand panel (still when reduce motion is on). */
function Heartbeat() {
  const beat = "M0 210 H150 l14 -10 l12 10 h14 l10 -62 l14 112 l12 -70 l10 20 h48 l10 -8 l10 8 H420 l14 -10 l12 10 h14 l10 -62 l14 112 l12 -70 l10 20 h48 l10 -8 l10 8 H800";
  return (
    <svg className="rd-auth__ecg" viewBox="0 0 800 400" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        <linearGradient id="rd-ecg-fade" x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0" />
          <stop offset="0.5" stopColor="#ffffff" stopOpacity="0.7" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path className="rd-auth__curve" d="M-20 330 C 180 270, 320 380, 520 310 S 760 250, 820 290" />
      <path className="rd-auth__curve rd-auth__curve--2" d="M-20 90 C 160 140, 360 40, 560 100 S 760 150, 820 110" />
      <path className="rd-auth__beat-base" d={beat} />
      <path className="rd-auth__beat" d={beat} stroke="url(#rd-ecg-fade)" pathLength={1} />
    </svg>
  );
}

/**
 * Frame for every staff way in (sign-in, unlock, choose facility, alerts): a calm brand panel on the
 * left, the form on the right. On a phone the panel is hidden and the brand sits above the form.
 */
export function AuthLayout({ children, onHome }: { children: ReactNode; onHome?: () => void }) {
  return (
    <div className="rd rd-auth">
      <aside className="rd-auth__brand">
        <Heartbeat />
        <div className="rd-auth__mark">
          <span className="rd-auth__glow" aria-hidden="true" />
          <img src="/logo-mark.svg" alt="" width={96} height={104} />
          <h2>MamaCare</h2>
          <p>Transforming Every Step of Motherhood.</p>
        </div>
        <p className="rd-auth__foot">Demo with synthetic data only.</p>
      </aside>

      <main className="rd-auth__panel">
        {onHome && (
          <button type="button" className="rd-auth__home" onClick={onHome}><Icon name="back" size={15} />Home</button>
        )}
        <div className="rd-auth__form">
          <div className="rd-auth__mobile-brand">
            <img src="/logo-mark.svg" alt="" width={56} height={60} />
            <strong>MamaCare</strong>
            <small>Transforming Every Step of Motherhood.</small>
          </div>
          {children}
        </div>
      </main>
    </div>
  );
}

export function StaffSignIn({ onFamily, onHome }: { onFamily: () => void; onHome: () => void }) {
  const { signIn } = useApp();
  const [identifier, setIdentifier] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [show, setShow] = useState(false);
  const [errors, setErrors] = useState<{ id?: string; pass?: string }>({});
  const [busy, setBusy] = useState("");
  const [forgot, setForgot] = useState(false);

  async function go(id: string, pass: string, tag: string) {
    setErrors({}); setBusy(tag);
    try { await signIn(id.trim(), pass); }
    catch (err) { setErrors({ pass: (err as Error).message || "That staff ID and passphrase do not match. Check them and try again." }); }
    finally { setBusy(""); }
  }
  function submit() {
    const e: { id?: string; pass?: string } = {};
    if (!identifier.trim()) e.id = "Enter your staff ID or phone number.";
    if (passphrase.length < 8) e.pass = passphrase ? "Your passphrase has at least 8 characters." : "Enter your passphrase.";
    if (e.id || e.pass) { setErrors(e); return; }
    void go(identifier, passphrase, "form");
  }

  return (
    <AuthLayout onHome={onHome}>
      <h1>Welcome back</h1>
      <p className="rd-auth__sub">Sign in with your staff ID or phone number.</p>

      <form className="rd-auth__fields" noValidate onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <div className="rd-field">
          <label htmlFor="rd-staff-id">Staff ID or phone</label>
          <span className={`rd-field__box ${errors.id ? "is-error" : ""}`}>
            <Icon name="badge" size={18} />
            <input id="rd-staff-id" value={identifier} onChange={(e) => setIdentifier(e.target.value)} placeholder="e.g. KAM-001" autoComplete="username"
              autoCapitalize="characters" aria-invalid={!!errors.id} aria-describedby={errors.id ? "rd-staff-id-err" : undefined} />
          </span>
          {errors.id && <p id="rd-staff-id-err" className="rd-field__error" role="alert"><Icon name="alert" size={15} />{errors.id}</p>}
        </div>
        <div className="rd-field">
          <label htmlFor="rd-staff-pass">Passphrase</label>
          <span className={`rd-field__box ${errors.pass ? "is-error" : ""}`}>
            <Icon name="lock" size={18} />
            <input id="rd-staff-pass" type={show ? "text" : "password"} value={passphrase} onChange={(e) => setPassphrase(e.target.value)} autoComplete="current-password"
              aria-invalid={!!errors.pass} aria-describedby={errors.pass ? "rd-staff-pass-err" : undefined} />
            <button type="button" className="rd-field__eye" onClick={() => setShow(!show)} aria-label={show ? "Hide passphrase" : "Show passphrase"} aria-pressed={show}>
              <Icon name={show ? "eyeOff" : "eye"} size={18} />
            </button>
          </span>
          {errors.pass && <p id="rd-staff-pass-err" className="rd-field__error" role="alert"><Icon name="alert" size={15} />{errors.pass}</p>}
        </div>
        <button type="button" className="rd-auth__forgot" aria-expanded={forgot} onClick={() => setForgot(!forgot)}>Forgot your passphrase?</button>
        {forgot && <p className="rd-auth__forgot-note">Ask your facility administrator to reset it. They will give you a one-time passphrase.</p>}
        <button type="submit" className="rd-auth__submit" disabled={!!busy} aria-busy={busy === "form"}>
          {busy === "form" ? <><span className="rd-spinner" aria-hidden="true" />Signing in…</> : "Sign in"}
        </button>
        <p className="rd-auth__hint">Your role and facility come from your account.</p>
      </form>

      {DEMO_LOGIN && (
        <div className="rd-auth__demo">
          <div className="rd-auth__divider"><span>Or try a demo account</span></div>
          <div className="rd-demo-cards">
            {DEMO.map((d) => (
              <button key={d.id} type="button" className={`rd-demo-card rd-demo-card--${d.kind} ${busy === d.id ? "is-selected" : ""}`} disabled={!!busy}
                aria-pressed={busy === d.id} onClick={() => void go(d.id, DEMO_PASSPHRASE, d.id)}>
                <span className="rd-demo-card__avatar">{busy === d.id ? <span className="rd-spinner rd-spinner--dark" aria-hidden="true" /> : d.name.replace("Dr. ", "").slice(0, 1)}</span>
                <strong>{d.name}</strong><small>{d.role}</small>
              </button>
            ))}
          </div>
        </div>
      )}

      <button type="button" className="rd-auth__switch rd-auth__switch--family" onClick={onFamily}>
        <span className="rd-auth__switch-icon"><Icon name="heart" size={18} /></span>
        <span>Mother or family? <b>Sign in with your phone</b></span><Icon name="chevron" size={16} />
      </button>
    </AuthLayout>
  );
}

/** The two demo people the pitch uses; any other demo account is found by search. */
const FEATURED = [
  { phone: "+256700000013", name: "Nakato Harriet", short: "Harriet", role: "MOTHER" as const, label: "Mother · 15 weeks" },
  { phone: "+256780000013", name: "Moses Nakato", short: "Moses", role: "KIN" as const, label: "Her husband" },
];

/** Family access: phone number, then a 6-digit SMS code. No passphrase. */
export function FamilySignInPage({ onSignedIn, onStaff, onHome }: {
  onSignedIn: (s: { role: "MOTHER" | "KIN"; viewerName: string }) => void; onStaff: () => void; onHome: () => void;
}) {
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState<{ demoCode?: string } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [who, setWho] = useState("");
  const accountsQ = useQuery({ queryKey: ["family-demo-accounts"], queryFn: () => api.familyDemoAccounts(), staleTime: 60_000, retry: false, enabled: DEMO_LOGIN });
  const needle = who.trim().toLowerCase();
  const digits = needle.replace(/\D/g, "").replace(/^0/, "");
  const matches = needle.length < 2 ? [] : (accountsQ.data ?? [])
    .filter((a) => `${a.name} ${a.relation}`.toLowerCase().includes(needle) || (digits.length >= 3 && a.phone.replace(/\D/g, "").includes(digits)))
    .slice(0, 3);

  async function request(p: string, tag: string) {
    setError(""); setBusy(tag);
    try { const r = await api.familyRequestCode({ phone: p }); setSent({ demoCode: r.demoCode }); return r; }
    catch (e) { setError((e as Error).message); return null; }
    finally { setBusy(""); }
  }
  async function verify(p: string, c: string, tag: string) {
    setError(""); setBusy(tag);
    try { const v = await api.familyVerify({ phone: p, code: c }); onSignedIn({ role: v.role, viewerName: v.viewerName }); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(""); }
  }
  /** Demo: ask for the code and use it in one tap (there is no SMS gateway in the prototype). */
  async function demo(p: string) {
    setPhone(p);
    const r = await request(p, p);
    if (r?.demoCode) await verify(p, r.demoCode, p);
  }

  return (
    <div className="rd rd-fam-auth">
      <button type="button" className="rd-fam-auth__home" onClick={onHome}><Icon name="back" size={15} />Home</button>
      <main className="rd-fam-auth__card">
        <img src="/logo-mark.svg" alt="MamaCare" className="rd-fam-auth__logo" />
        <h1>{sent ? "Enter your code" : "Hello, mama"}</h1>
        <p className="rd-fam-auth__sub">{sent ? `Sent to ${phone}` : "Sign in with your phone."}</p>

        {!sent ? (
          <form className="rd-auth__fields" onSubmit={(e) => { e.preventDefault(); void request(phone, "form"); }}>
            <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+256 7•• ••• •••" autoComplete="tel" aria-label="Phone number" required />
            {error && <p role="alert" className="rd-auth__error"><Icon name="alert" size={16} />{error}</p>}
            <button type="submit" className="rd-btn rd-btn--primary rd-btn--lg" disabled={!!busy}>{busy === "form" ? "Sending…" : "Send code"}</button>
          </form>
        ) : (
          <form className="rd-auth__fields" onSubmit={(e) => { e.preventDefault(); void verify(phone, code, "form"); }}>
            {sent.demoCode && <div className="rd-auth__sms" aria-label="Demo SMS"><small>Demo SMS</small>Your code: <b>{sent.demoCode}</b></div>}
            <input className="rd-auth__code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} aria-label="6-digit code" placeholder="••••••" autoFocus required />
            {error && <p role="alert" className="rd-auth__error"><Icon name="alert" size={16} />{error}</p>}
            <button type="submit" className="rd-btn rd-btn--primary rd-btn--lg" disabled={!!busy || code.length !== 6}>{busy === "form" ? "Signing in…" : "Sign in"}</button>
            <button type="button" className="rd-btn rd-btn--ghost" onClick={() => { setSent(null); setCode(""); setError(""); }}>Change number</button>
          </form>
        )}

        {DEMO_LOGIN && !sent && (
          <div className="rd-fam-auth__demo">
            <small>Try the demo</small>
            <div className="rd-fam-auth__people">
              {FEATURED.map((d) => (
                <button key={d.phone} type="button" disabled={!!busy} onClick={() => void demo(d.phone)}>
                  <span className="rd-avatar">{d.name.split(" ").map((n) => n[0]).join("")}</span>
                  <span><strong>{busy === d.phone ? "Opening…" : d.short}</strong><small>{d.role === "MOTHER" ? "Mother" : "Husband"}</small></span>
                </button>
              ))}
            </div>
            <details className="rd-fam-auth__more">
              <summary>Someone else</summary>
              <input type="search" value={who} onChange={(e) => setWho(e.target.value)} placeholder="Name or phone" aria-label="Find a demo account" autoComplete="off" />
              {matches.length > 0 && (
                <div className="rd-auth__matches">
                  {matches.map((a) => (
                    <button key={`${a.role}-${a.phone}`} type="button" disabled={!!busy} onClick={() => void demo(a.phone)}>
                      <span><strong>{a.name}</strong><small>{a.relation}</small></span>
                      <span className={`rd-chip ${a.role === "MOTHER" ? "" : "rd-chip--grey"}`}>{a.role === "MOTHER" ? "Mother" : "Family"}</span>
                    </button>
                  ))}
                </div>
              )}
            </details>
          </div>
        )}
      </main>
      <footer className="rd-fam-auth__foot">
        <button type="button" onClick={onStaff}>Health worker? <b>Staff sign in</b></button>
        <span>Demo with synthetic data only</span>
      </footer>
    </div>
  );
}

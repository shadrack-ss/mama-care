import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { api } from "../api";
import { useApp } from "../state/app";
import { Icon } from "./Icon";

/** One-tap demo sign-in for reviewers. Build with VITE_DEMO_LOGIN=false before any real data is used. */
const DEMO_LOGIN = import.meta.env.VITE_DEMO_LOGIN !== "false";
const DEMO_PASSPHRASE = "mamacare-demo";
const DEMO = [
  { id: "KAM-001", name: "Prossy", role: "Nurse", place: "Kamwokya HC III" },
  { id: "NAK-001", name: "Dr. Okello", role: "Hospital doctor", place: "Nakasero HC IV" },
  { id: "MUK-001", name: "Dr. Ssali", role: "Hospital doctor", place: "Mukono HC IV" },
  { id: "ADM-001", name: "Admin", role: "Facility admin", place: "All facilities" },
] as const;

/**
 * Split-screen frame for every way in (staff and family): the story on the left, the form on the
 * right. Fits one screen on a laptop; on a phone the left side becomes a short header band.
 */
export function AuthLayout({ children, onHome }: { children: ReactNode; onHome?: () => void }) {
  return (
    <div className="rd rd-auth">
      <aside className="rd-auth__brand">
        <div className="rd-auth__logo">
          <span className="rd-auth__tile"><img src="/logo-mark.svg" alt="" width={30} height={32} /></span>
          <div><strong>Mama Care</strong><small>Maternal referrals · Uganda</small></div>
        </div>

        <div className="rd-auth__story">
          <h2>Every referral answered.</h2>
          <p>When a nurse refers a mother, the hospital is alerted at once, and the alert keeps climbing until someone takes responsibility.</p>
        </div>

        <div className="rd-auth__live" aria-hidden="true">
          <div className="rd-auth__live-head"><span className="rd-auth__pulse" />Live referral · Urgent</div>
          <ol>
            <li><time>0:00</time>On-duty doctor</li>
            <li><time>0:15</time>Next nurse</li>
            <li><time>0:30</time>Facility in-charge</li>
            <li className="ack"><time>0:38</time>Acknowledged by Dr. Okello <Icon name="check" size={15} /></li>
          </ol>
        </div>

        <p className="rd-auth__foot">Demo with synthetic data only.</p>
      </aside>

      <main className="rd-auth__panel">
        {onHome && (
          <button type="button" className="rd-auth__home" onClick={onHome}><Icon name="back" size={15} />Home</button>
        )}
        <div className="rd-auth__form">{children}</div>
      </main>
    </div>
  );
}

export function StaffSignIn({ onFamily, onHome }: { onFamily: () => void; onHome: () => void }) {
  const { signIn } = useApp();
  const [identifier, setIdentifier] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");

  async function go(id: string, pass: string, tag: string) {
    setError(""); setBusy(tag);
    try { await signIn(id.trim(), pass); }
    catch (err) { setError((err as Error).message); }
    finally { setBusy(""); }
  }

  return (
    <AuthLayout onHome={onHome}>
      <h1>Welcome back</h1>
      <p className="rd-auth__sub">Sign in with your staff ID or phone number.</p>

      <form className="rd-auth__fields" onSubmit={(e) => { e.preventDefault(); void go(identifier, passphrase, "form"); }}>
        <label>Staff ID or phone
          <input value={identifier} onChange={(e) => setIdentifier(e.target.value)} placeholder="e.g. KAM-001" autoComplete="username" autoCapitalize="characters" required />
        </label>
        <label>Passphrase
          <span className="rd-auth__pass">
            <input type={show ? "text" : "password"} value={passphrase} onChange={(e) => setPassphrase(e.target.value)} autoComplete="current-password" minLength={8} required />
            <button type="button" onClick={() => setShow(!show)}>{show ? "Hide" : "Show"}</button>
          </span>
        </label>
        {error && <p role="alert" className="rd-auth__error"><Icon name="alert" size={16} />{error}</p>}
        <button type="submit" className="rd-btn rd-btn--primary rd-btn--lg" disabled={!!busy}>{busy === "form" ? "Signing in…" : "Sign in"}</button>
        <p className="rd-auth__hint">Forgot your passphrase? Ask your facility administrator. Your role and facility come from your account.</p>
      </form>

      {DEMO_LOGIN && (
        <div className="rd-auth__demo">
          <div className="rd-auth__divider"><span>Or try a demo account</span></div>
          <div className="rd-auth__demo-grid">
            {DEMO.map((d) => (
              <button key={d.id} type="button" disabled={!!busy} onClick={() => void go(d.id, DEMO_PASSPHRASE, d.id)}>
                <span className="rd-avatar">{d.name.replace("Dr. ", "").slice(0, 1)}</span>
                <span><strong>{busy === d.id ? "Signing in…" : d.name}</strong><small>{d.role}</small></span>
              </button>
            ))}
          </div>
        </div>
      )}

      <button type="button" className="rd-auth__switch" onClick={onFamily}>
        <Icon name="heart" size={16} /><span>Mother or family? <b>Sign in with your phone</b></span><Icon name="chevron" size={15} />
      </button>
    </AuthLayout>
  );
}

/** The two demo people the pitch uses; any other demo account is found by search. */
const FEATURED = [
  { phone: "+256700000013", name: "Nakato Harriet", role: "MOTHER" as const, label: "Mother · 15 weeks" },
  { phone: "+256780000013", name: "Moses Nakato", role: "KIN" as const, label: "Her husband" },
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
    <AuthLayout onHome={onHome}>
      <span className="rd-auth__badge"><Icon name="heart" size={14} />Family access</span>
      <h1>{sent ? "Enter your code" : "Hello, welcome"}</h1>
      <p className="rd-auth__sub">{sent ? `We sent a 6-digit code to ${phone}.` : "For mothers and their next of kin. Sign in with your phone number."}</p>

      {!sent ? (
        <form className="rd-auth__fields" onSubmit={(e) => { e.preventDefault(); void request(phone, "form"); }}>
          <label>Phone number
            <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+256 7•• ••• •••" autoComplete="tel" required />
          </label>
          {error && <p role="alert" className="rd-auth__error"><Icon name="alert" size={16} />{error}</p>}
          <button type="submit" className="rd-btn rd-btn--primary rd-btn--lg" disabled={!!busy}>{busy === "form" ? "Sending…" : "Send code"}</button>
          <p className="rd-auth__hint">No passphrase to remember. You only see your own pregnancy, or the mother who named you as next of kin.</p>
        </form>
      ) : (
        <form className="rd-auth__fields" onSubmit={(e) => { e.preventDefault(); void verify(phone, code, "form"); }}>
          {sent.demoCode && (
            <div className="rd-auth__sms" aria-label="Demo SMS">
              <small>Demo SMS · no SMS gateway in the prototype</small>
              Mama Care sign-in code: <b>{sent.demoCode}</b>
            </div>
          )}
          <label>6-digit code
            <input className="rd-auth__code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} autoFocus required />
          </label>
          {error && <p role="alert" className="rd-auth__error"><Icon name="alert" size={16} />{error}</p>}
          <button type="submit" className="rd-btn rd-btn--primary rd-btn--lg" disabled={!!busy || code.length !== 6}>{busy === "form" ? "Signing in…" : "Sign in"}</button>
          <button type="button" className="rd-btn rd-btn--ghost" onClick={() => { setSent(null); setCode(""); setError(""); }}>Use a different number</button>
        </form>
      )}

      {DEMO_LOGIN && !sent && (
        <div className="rd-auth__demo">
          <div className="rd-auth__divider"><span>Or try a demo account</span></div>
          <div className="rd-auth__demo-grid rd-auth__demo-grid--2">
            {FEATURED.map((d) => (
              <button key={d.phone} type="button" disabled={!!busy} onClick={() => void demo(d.phone)}>
                <span className="rd-avatar">{d.name.split(" ").map((n) => n[0]).join("")}</span>
                <span><strong>{busy === d.phone ? "Signing in…" : d.name}</strong><small>{d.label}</small></span>
              </button>
            ))}
          </div>
          <div className="rd-auth__find">
            <input type="search" value={who} onChange={(e) => setWho(e.target.value)} placeholder="Find another demo mother or next of kin" aria-label="Find a demo account" autoComplete="off" />
            {matches.length > 0 && (
              <div className="rd-auth__matches">
                {matches.map((a) => (
                  <button key={`${a.role}-${a.phone}`} type="button" disabled={!!busy} onClick={() => void demo(a.phone)}>
                    <span><strong>{a.name}</strong><small>{a.relation}</small></span>
                    <span className={`rd-chip ${a.role === "MOTHER" ? "" : "rd-chip--grey"}`}>{a.role === "MOTHER" ? "Mother" : "Next of kin"}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      <button type="button" className="rd-auth__switch" onClick={onStaff}>
        <Icon name="hospital" size={16} /><span>Health worker? <b>Staff sign in</b></span><Icon name="chevron" size={15} />
      </button>
    </AuthLayout>
  );
}

import { Icon, type IconName } from "./Icon";

/**
 * Public landing page: explains in one scroll what Mama Care solves, then leads to sign-in.
 * Kept deliberately simple; every claim here matches what the demo actually does.
 */
export function Landing({ onStaff, onFamily }: { onStaff: () => void; onFamily: () => void }) {
  const problems: [IconName, string, string][] = [
    ["arrows", "Referrals get lost", "A nurse sends a mother to a hospital with a paper note or a call nobody answers. The hospital doesn't know she is coming."],
    ["alert", "Missing tests go unnoticed", "A blood test that wasn't done just stays blank. Nobody is reminded, so a problem like anaemia can be missed."],
    ["users", "Families are left out", "The husband or relative who arranges transport doesn't know she has been referred, or where to take her."],
  ];
  const steps: [string, string][] = [
    ["Register", "The nurse records the mother and her antenatal visits."],
    ["Flag", "A missing or worrying result raises a flag. It is never silent."],
    ["Refer", "One tap sends her details to the hospital, safely."],
    ["Escalate", "The hospital is alerted, and the alert climbs every 15 seconds until someone answers."],
    ["Arrive", "The hospital records her arrival and outcome. The loop is closed."],
  ];
  const roles: [IconName, string, string, string[]][] = [
    ["clipboard", "Nurse", "Health centre II / III", ["Mothers due today and overdue", "Visits, results and flags", "Refer and track in real time"]],
    ["hospital", "Hospital doctor", "Receiving facility", ["Incoming referrals with a live timer", "The handover before she arrives", "Acknowledge, arrival, outcome"]],
    ["chart", "District admin", "Oversight", ["How fast referrals are answered", "Who is in the escalation chain", "Full audit log"]],
    ["heart", "Mother and family", "On their own phone", ["Her visits in plain words", "Where to go and what to bring", "A help button that alerts family"]],
  ];
  const safe: [IconName, string, string][] = [
    ["shield", "Flags inform, clinicians decide", "The system highlights risks but never blocks care."],
    ["phone", "No medical detail in SMS", "Messages carry only the facility name and a reference code."],
    ["users", "She controls what family sees", "Results and diagnoses are never shared with family."],
    ["clipboard", "Every access is logged", "A tamper-evident audit trail records who saw what."],
  ];

  return (
    <div className="rd rd-landing">
      <header className="rd-l-nav">
        <div className="rd-l-wrap">
          <div className="rd-brand" style={{ padding: 0 }}>
            <span className="rd-brand__mark">MC</span>
            <div><strong>Mama Care</strong><small>Maternal referrals, Uganda</small></div>
          </div>
          <nav aria-label="Page sections">
            <a href="#problem">The problem</a>
            <a href="#how">How it works</a>
            <a href="#who">Who it's for</a>
          </nav>
          <div className="rd-l-nav__cta">
            <button type="button" className="rd-btn rd-btn--ghost" onClick={onFamily}>Mother or family</button>
            <button type="button" className="rd-btn rd-btn--primary" onClick={onStaff}>Staff sign in</button>
          </div>
        </div>
      </header>

      <section className="rd-hero">
        <div className="rd-l-wrap">
          <div>
            <span className="rd-eyebrow">For health centres and referral hospitals</span>
            <h1>No mother lost between the clinic and the hospital.</h1>
            <p className="rd-lead">
              Mama Care alerts the hospital the moment a nurse refers a mother, keeps escalating until someone answers,
              and tells her family where to go.
            </p>
            <div className="rd-hero__cta">
              <button type="button" className="rd-btn rd-btn--primary rd-btn--lg" onClick={onStaff}>Staff sign in</button>
              <a className="rd-btn rd-btn--outline rd-btn--lg" href="#how">See how it works</a>
            </div>
            <div className="rd-hero__points">
              <span><Icon name="check" size={16} />Works on basic Android phones</span>
              <span><Icon name="check" size={16} />SMS alerts</span>
              <span><Icon name="check" size={16} />Every referral answered</span>
            </div>
          </div>

          <div className="rd-preview" aria-label="Example of a referral escalating">
            <div className="rd-preview__head">
              <div><strong>Referral MC-4A00 · Urgent</strong><div className="rd-muted" style={{ fontSize: 13 }}>Kamwokya HC III → Nakasero Hospital</div></div>
              <span className="rd-chip rd-chip--green">Acknowledged</span>
            </div>
            <div className="rd-preview__steps">
              <div className="rd-preview__step"><time>0:00</time><span>On-duty doctor alerted</span><span className="rd-chip rd-chip--grey">No answer</span></div>
              <div className="rd-preview__step"><time>0:15</time><span>Next nurse alerted</span><span className="rd-chip rd-chip--grey">No answer</span></div>
              <div className="rd-preview__step"><time>0:30</time><span>Facility in-charge alerted</span><span className="rd-chip rd-chip--amber">Escalating</span></div>
              <div className="rd-preview__step rd-preview__step--ack"><time>0:38</time><span><strong>Dr. Okello acknowledged</strong></span><Icon name="check" /></div>
            </div>
            <p className="rd-muted" style={{ fontSize: 12, marginTop: 12 }}>Her husband has been sent an SMS with where to take her.</p>
          </div>
        </div>
      </section>

      <section className="rd-l-section" id="problem">
        <div className="rd-l-wrap">
          <div className="rd-l-head">
            <h2>Three things go wrong today</h2>
            <p>At small health centres, mothers who need urgent care can fall through the gaps on the way to the hospital.</p>
          </div>
          <div className="rd-l-cards">
            {problems.map(([icon, title, text]) => (
              <div className="rd-l-card" key={title}>
                <div className="rd-l-card__icon"><Icon name={icon} size={20} /></div>
                <h3>{title}</h3>
                <p>{text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="rd-l-section rd-l-section--tint" id="how">
        <div className="rd-l-wrap">
          <div className="rd-l-head">
            <h2>How it works</h2>
            <p>From the first antenatal visit to her arrival at the hospital, every step is recorded and nobody can ignore a referral.</p>
          </div>
          <div className="rd-steps">
            {steps.map(([title, text], i) => (
              <div className={`rd-step ${title === "Escalate" ? "rd-step--key" : ""}`} key={title}>
                <b>{i + 1}</b>
                <h3>{title}</h3>
                <p>{text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="rd-l-section" id="who">
        <div className="rd-l-wrap">
          <div className="rd-l-head">
            <h2>Built for everyone in the chain</h2>
            <p>Each person sees only what they need, and the server checks their role on every request.</p>
          </div>
          <div className="rd-l-cards rd-l-cards--4">
            {roles.map(([icon, title, sub, items]) => (
              <div className="rd-l-card" key={title}>
                <div className="rd-l-card__icon"><Icon name={icon} size={20} /></div>
                <h3>{title}</h3>
                <p style={{ marginTop: 2, fontSize: 13 }}>{sub}</p>
                <ul>{items.map((i) => <li key={i}>{i}</li>)}</ul>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="rd-l-section rd-l-section--tint">
        <div className="rd-l-wrap">
          <div className="rd-l-head"><h2>Safe by design</h2></div>
          <div className="rd-l-cards rd-l-cards--4">
            {safe.map(([icon, title, text]) => (
              <div className="rd-l-card" key={title}>
                <div className="rd-l-card__icon"><Icon name={icon} size={20} /></div>
                <h3>{title}</h3>
                <p>{text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="rd-l-cta">
        <div className="rd-l-wrap">
          <div>
            <h2>See it in action</h2>
            <p>Sign in with a demo account: a nurse, a hospital doctor, an administrator, or a mother.</p>
          </div>
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
            <button type="button" className="rd-btn rd-btn--outline rd-btn--lg" onClick={onFamily}>Mother or family</button>
            <button type="button" className="rd-btn rd-btn--primary rd-btn--lg" onClick={onStaff}>Staff sign in</button>
          </div>
        </div>
      </section>

      <footer className="rd-l-foot">
        <div className="rd-l-wrap">
          <span>© 2026 Mama Care</span>
          <span>Demo with synthetic data only. Clinical thresholds are provisional and not yet validated.</span>
        </div>
      </footer>
    </div>
  );
}

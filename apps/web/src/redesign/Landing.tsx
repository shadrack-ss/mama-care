import { Icon } from "./Icon";

/**
 * Public landing page: a short introduction (what it is, how it works in three steps) and the way in.
 * Every claim here matches what the demo actually does.
 */
export function Landing({ onStaff, onFamily }: { onStaff: () => void; onFamily: () => void }) {
  const steps: [string, string][] = [
    ["Register", "The nurse registers the mother, and her family, in a few minutes. Duplicates are checked first."],
    ["Follow", "Every antenatal visit is recorded. A missing test is flagged, never forgotten."],
    ["Remind", "Visit reminders and short texts reach the mother and, with her agreement, her family."],
    ["Refer", "One tap sends her to the hospital, online or offline. The alert climbs every 15 seconds until someone answers."],
    ["Her own app", "She sees her visits, her messages and what her family may see."],
    ["Community", "Mothers ask questions. Other mothers, nurses and doctors answer."],
  ];

  return (
    <div className="rd rd-landing rd-landing--min">
      <header className="rd-l-nav">
        <div className="rd-l-wrap">
          <div className="rd-brand" style={{ padding: 0 }}>
            <span className="rd-brand__mark"><img src="/logo-mark.svg" alt="" /></span>
            <div><strong>MamaCare</strong><small>Transforming Maternal Health Care</small></div>
          </div>
          <div className="rd-l-nav__cta">
            <button type="button" className="rd-btn rd-btn--ghost" onClick={onFamily}>Mother or family</button>
            <button type="button" className="rd-btn rd-btn--primary" onClick={onStaff}>Staff sign in</button>
          </div>
        </div>
      </header>

      <main className="rd-hero">
        <div className="rd-l-wrap">
          <div>
            <h1>Care for every mother, from her first visit to the day she delivers.</h1>
            <p className="rd-lead">
              MamaCare helps clinics register mothers, follow every antenatal visit and remind them to come. Mothers have
              their own app, and a community to ask questions. When a mother needs a hospital, one tap refers her and the
              alert keeps climbing until someone answers.
            </p>
            <div className="rd-hero__cta">
              <button type="button" className="rd-btn rd-btn--primary rd-btn--lg" onClick={onStaff}>Staff sign in</button>
              <button type="button" className="rd-btn rd-btn--outline rd-btn--lg" onClick={onFamily}>Mother or family</button>
            </div>
          </div>

          <div className="rd-preview" aria-label="Example of an emergency referral escalating">
            <small className="rd-preview__cap">When it cannot wait</small>
            <div className="rd-preview__head">
              <div><strong>Emergency referral · Urgent</strong><div className="rd-muted" style={{ fontSize: 13 }}>Kamwokya HC III → Nakasero HC IV</div></div>
              <span className="rd-chip rd-chip--green">Answered</span>
            </div>
            <div className="rd-preview__steps">
              <div className="rd-preview__step"><time>0:00</time><span>On-duty doctor alerted</span><span className="rd-chip rd-chip--grey">No answer</span></div>
              <div className="rd-preview__step"><time>0:15</time><span>Next nurse alerted</span><span className="rd-chip rd-chip--grey">No answer</span></div>
              <div className="rd-preview__step"><time>0:30</time><span>Facility in-charge alerted</span><span className="rd-chip rd-chip--amber">Escalating</span></div>
              <div className="rd-preview__step rd-preview__step--ack"><time>0:38</time><span><strong>Dr. Okello acknowledged</strong></span><Icon name="check" /></div>
            </div>
          </div>
        </div>

        <div className="rd-l-wrap rd-l-steps">
          {steps.map(([title, text], i) => (
            <div className="rd-l-step" key={title}>
              <b>{i + 1}</b>
              <div><h3>{title}</h3><p>{text}</p></div>
            </div>
          ))}
        </div>
      </main>

      <footer className="rd-l-foot">
        <div className="rd-l-wrap">
          <span>© 2026 MamaCare</span>
          <span>Demo with synthetic data only. Clinical thresholds are provisional.</span>
        </div>
      </footer>
    </div>
  );
}

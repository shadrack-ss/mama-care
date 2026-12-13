import { Icon, type IconName } from "./Icon";

/**
 * Public landing page: what Mama Care is, how it works, and the two ways in. Every claim matches what
 * the demo actually does; figures are marked as demo data.
 */
export function Landing({ onStaff, onFamily }: { onStaff: () => void; onFamily: () => void }) {
  const steps: { title: string; text: string; icon: IconName; preview: React.ReactNode }[] = [
    {
      title: "Record", icon: "clipboard",
      text: "The nurse registers the mother and her antenatal visits. A missing test becomes a task, never silence.",
      preview: <><span className="rd-chip rd-chip--amber rd-chip--risk"><Icon name="clock" size={12} />Hb not done</span><span className="rd-l-mini">Visit 3 of 8 · 24 weeks</span></>,
    },
    {
      title: "Refer", icon: "arrows",
      text: "One tap sends her to the hospital, with her results. Offline, it is saved and sends itself later.",
      preview: <><span className="rd-chip rd-chip--grey">Saved · sends when connected</span><span className="rd-l-mini">To Nakasero HC IV</span></>,
    },
    {
      title: "Escalate", icon: "bell",
      text: "The alert climbs to the next person every 15 seconds until someone at the hospital answers.",
      preview: <><span className="rd-chip rd-chip--green rd-chip--risk"><Icon name="check" size={12} />Answered in 0:38</span><span className="rd-l-mini">by Dr. Okello</span></>,
    },
  ];

  return (
    <div className="rd rd-landing rd-landing--warm">
      <header className="rd-l-nav">
        <div className="rd-l-wrap">
          <div className="rd-brand" style={{ padding: 0 }}>
            <span className="rd-brand__mark"><img src="/logo-mark.svg" alt="" /></span>
            <div><strong>Mama Care</strong><small>Maternal referrals, Uganda</small></div>
          </div>
          <div className="rd-l-nav__cta">
            <button type="button" className="rd-btn rd-btn--ghost" onClick={onFamily}>Mother or family</button>
            <button type="button" className="rd-btn rd-btn--primary" onClick={onStaff}>Staff sign in</button>
          </div>
        </div>
      </header>

      <main>
        <section className="rd-hero rd-hero--warm">
          <div className="rd-l-wrap">
            <div>
              <p className="rd-l-kicker"><span className="rd-l-kicker__dot" />For health centres and referral hospitals</p>
              <h1>No mother lost <em>between the clinic and the hospital.</em></h1>
              <p className="rd-lead">
                When a nurse refers a mother, the hospital is alerted at once, and the alert keeps climbing until
                someone takes responsibility for her.
              </p>
              <div className="rd-hero__cta">
                <button type="button" className="rd-btn rd-btn--primary rd-btn--lg" onClick={onStaff}>Staff sign in<Icon name="chevron" size={16} /></button>
                <button type="button" className="rd-btn rd-btn--outline rd-btn--lg" onClick={onFamily}>Mother or family</button>
              </div>
            </div>

            <div className="rd-esc" aria-label="Example: a referral escalating until the hospital answers">
              <div className="rd-esc__head">
                <span className="rd-esc__pulse" aria-hidden="true" />
                <div><strong>Urgent referral</strong><small>Kamwokya HC III → Nakasero HC IV</small></div>
                <span className="rd-esc__clock" aria-hidden="true">0:38</span>
              </div>
              <ol className="rd-esc__steps">
                <li style={{ "--i": 0 } as React.CSSProperties}><time>0:00</time><span>On-duty doctor alerted</span><em className="rd-chip rd-chip--grey">No answer</em></li>
                <li style={{ "--i": 1 } as React.CSSProperties}><time>0:15</time><span>Next nurse alerted</span><em className="rd-chip rd-chip--grey">No answer</em></li>
                <li style={{ "--i": 2 } as React.CSSProperties}><time>0:30</time><span>Facility in-charge alerted</span><em className="rd-chip rd-chip--amber">Escalating</em></li>
                <li className="rd-esc__ack" style={{ "--i": 3 } as React.CSSProperties}><time>0:38</time><span><strong>Dr. Okello acknowledged</strong></span><span className="rd-esc__check"><Icon name="check" size={16} /></span></li>
              </ol>
              <p className="rd-esc__foot">Example with synthetic data</p>
            </div>
          </div>
        </section>

        <section className="rd-trust" aria-label="Demo figures">
          <div className="rd-l-wrap">
            <div><strong>4</strong><span>facilities connected</span></div>
            <div><strong>0:38</strong><span>typical time to an answer</span></div>
            <div><strong><Icon name="sync" size={20} /></strong><span>works offline, sends when connected</span></div>
            <p>Demo figures · synthetic data</p>
          </div>
        </section>

        <section className="rd-l-section">
          <div className="rd-l-wrap">
            <h2 className="rd-l-title">From the first visit to the hospital bed</h2>
            <ol className="rd-journey-l">
              {steps.map((s, i) => (
                <li key={s.title}>
                  <span className="rd-journey-l__icon"><Icon name={s.icon} size={20} /><b>{i + 1}</b></span>
                  <h3>{s.title}</h3>
                  <p>{s.text}</p>
                  <div className="rd-journey-l__preview">{s.preview}</div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="rd-l-section rd-l-section--paths">
          <div className="rd-l-wrap rd-paths">
            <div className="rd-path">
              <span className="rd-path__icon"><Icon name="hospital" size={22} /></span>
              <h2>For health workers</h2>
              <p>Register mothers, record visits, refer in one tap, and see the moment the hospital answers. Works on a phone, even offline.</p>
              <button type="button" className="rd-btn rd-btn--primary rd-btn--lg" onClick={onStaff}>Staff sign in</button>
            </div>
            <div className="rd-path rd-path--warm">
              <span className="rd-path__icon"><Icon name="heart" size={22} /></span>
              <h2>For mothers and families</h2>
              <p>Follow her care in plain words: where she was referred, that the hospital is ready for her, and her next visit.</p>
              <button type="button" className="rd-btn rd-btn--outline rd-btn--lg" onClick={onFamily}>Open with a phone code</button>
            </div>
          </div>
        </section>
      </main>

      <footer className="rd-l-foot">
        <div className="rd-l-wrap">
          <span>© 2026 Mama Care</span>
          <span>Demo with synthetic data only. Clinical thresholds are provisional.</span>
        </div>
      </footer>
    </div>
  );
}

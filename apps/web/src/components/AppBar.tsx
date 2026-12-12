/**
 * The pink header from the Figma screens: either the brand row (tab screens) or a back link
 * (detail screens), then the screen title and a subtitle, with the sync tag on the right.
 */
export function SyncTag({ offline, unsent }: { offline: boolean; unsent: number }) {
  if (!offline && unsent === 0) return <span className="sync-tag sync-tag--ok">Synced</span>;
  return <span className="sync-tag sync-tag--warn">{offline ? "Offline" : "Sending"} · {unsent} not yet sent</span>;
}

export function AppBar({ title, subtitle, onBack, brand, offline, unsent, onSignOut }: {
  title: string; subtitle?: string; onBack?: () => void; brand?: boolean; offline: boolean; unsent: number; onSignOut?: () => void;
}) {
  // Phones show Sign out here; the laptop sidebar has its own.
  const right = (
    <span className="appbar-right">
      <SyncTag offline={offline} unsent={unsent} />
      {onSignOut && <button type="button" className="appbar-out" onClick={onSignOut}>Sign out</button>}
    </span>
  );
  return (
    <header className="appbar">
      {brand || !onBack ? (
        <div className="appbar-row">
          {brand ? (
            <span className="appbar-brand"><img src="/logo-mark.svg" width={24} height={26} alt="" /><span>Mama Care</span></span>
          ) : <span />}
          {right}
        </div>
      ) : (
        <div className="appbar-row">
          <button className="appbar-back" onClick={onBack}>← Back</button>
          {right}
        </div>
      )}
      <h1 className="appbar-title">{title}</h1>
      {subtitle && <p className="appbar-sub">{subtitle}</p>}
    </header>
  );
}

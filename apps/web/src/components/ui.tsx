import type React from "react";

export function Button({ children, variant = "primary", className = "", ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: string }) {
  return <button className={`button button--${variant} ${className}`} {...props}>{children}</button>;
}


export function RiskTag({ risk }: { risk: string }) {
  const text = risk === "high" ? "Urgent" : risk === "medium" ? "Watch" : "Routine";
  return <span className={`tag tag--${risk}`}>{text}</span>;
}


export function Back({ onClick }: { onClick: () => void }) {
  return <button className="back" onClick={onClick} aria-label="Go back">← <span>Back</span></button>;
}


export function Stat({ value, label, hint, urgent = false }: { value: number; label: string; hint: string; urgent?: boolean }) {
  return <article className={`stat-card ${urgent ? "stat-card--urgent" : ""}`}><strong>{value}</strong><span>{label}</span><small>{hint}</small></article>;
}


export function SectionTitle({ title, action, onAction }: { title: string; action?: string; onAction?: () => void }) {
  return <div className="section-title"><h2>{title}</h2>{action && <button onClick={onAction}>{action} →</button>}</div>;
}


export function Detail({ label, value }: { label: string; value: string }) {
  return <div><span>{label}</span><strong>{value}</strong></div>;
}


export function Field({ label, value, setValue, type = "text", suffix, error, disabled }: { label: string; value: string; setValue: (s: string) => void; type?: string; suffix?: string; error?: string; disabled?: boolean }) {
  return <label className="field">{label}<div className="input-wrap"><input type={type} value={value} onChange={(e) => setValue(e.target.value)} disabled={disabled} />{suffix && <span>{suffix}</span>}</div>{error && <small className="error">{error}</small>}</label>;
}



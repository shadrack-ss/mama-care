import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { MessageWire, SendMessageRequest } from "@mama-care/shared";
import { uuidv7 } from "uuidv7";
import { api } from "../api";
import { Icon } from "./Icon";

type Template = SendMessageRequest["template"];
const TEMPLATES: { value: Template; label: string; help: string }[] = [
  { value: "VISIT_REMINDER", label: "Remind about a clinic visit", help: "Tells them the date and the clinic." },
  { value: "COME_TO_CLINIC", label: "Please come to the clinic", help: "Asks them to come as soon as they can." },
  { value: "CALL_CLINIC", label: "Please call the clinic", help: "Asks them to phone the clinic." },
  { value: "CUSTOM", label: "Write a short message", help: "Up to 140 characters. Medical details are blocked." },
];

/**
 * A nurse or doctor texts the mother, or a next of kin. Approved wordings or a short note; the server refuses anything
 * medical. Only people who agreed to SMS can be chosen. The result lands in the message log below.
 */
export function MessageComposer({ motherId, firstName }: { motherId: string; firstName: string }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["recipients", motherId], queryFn: () => api.messageRecipients(motherId) });
  const [who, setWho] = useState("MOTHER");
  const [template, setTemplate] = useState<Template>("VISIT_REMINDER");
  const [text, setText] = useState("");
  const [visitOn, setVisitOn] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<MessageWire | null>(null);
  const [error, setError] = useState("");

  const recipients = q.data ?? [];
  const chosen = recipients.find((r) => (r.role === "MOTHER" ? "MOTHER" : r.kinId) === who);
  const canSend = !!chosen?.smsConsent && !busy && (template !== "CUSTOM" || text.trim().length > 0);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!chosen) return;
    setBusy(true); setError(""); setResult(null);
    try {
      const msg = await api.sendMessage(motherId, {
        idemKey: uuidv7(), to: chosen.role, ...(chosen.role === "KIN" ? { kinId: chosen.kinId } : {}), template,
        ...(template === "CUSTOM" ? { text: text.trim() } : {}), ...(template === "VISIT_REMINDER" && visitOn ? { visitOn } : {}),
      });
      setResult(msg);
      if (template === "CUSTOM") setText("");
      void qc.invalidateQueries({ queryKey: ["messages", motherId] });
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }

  return (
    <form className="rd-compose" onSubmit={send}>
      <h3>Send a text message</h3>
      {q.isPending && <p className="rd-muted">Loading who can be texted…</p>}
      <div className="rd-of__who" role="radiogroup" aria-label="Send to">
        {recipients.map((r) => {
          const value = r.role === "MOTHER" ? "MOTHER" : r.kinId!;
          return (
            <label key={value} className={`${who === value ? "on" : ""} ${r.smsConsent ? "" : "off"}`}>
              <input type="radio" name={`to-${motherId}`} value={value} checked={who === value} onChange={() => setWho(value)} disabled={!r.smsConsent} />
              <span><strong>{r.role === "MOTHER" ? firstName : r.name}</strong> <small>{r.label}{r.phoneHint ? ` · phone ${r.phoneHint}` : " · no phone"}{r.smsConsent ? "" : " · has not agreed to SMS"}</small></span>
            </label>
          );
        })}
      </div>
      <label className="rd-compose__field">What to say
        <select value={template} onChange={(e) => setTemplate(e.target.value as Template)}>
          {TEMPLATES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
        </select>
        <small>{TEMPLATES.find((t) => t.value === template)?.help}</small>
      </label>
      {template === "VISIT_REMINDER" && (
        <label className="rd-compose__field">Visit date <small>Leave empty for her next scheduled visit.</small>
          <input type="date" value={visitOn} onChange={(e) => setVisitOn(e.target.value)} />
        </label>
      )}
      {template === "CUSTOM" && (
        <label className="rd-compose__field">Message <small>{text.length}/140. Never put results, conditions or names in a text.</small>
          <textarea rows={2} maxLength={140} value={text} onChange={(e) => setText(e.target.value)} placeholder="For example: Please bring your clinic card" />
        </label>
      )}
      {error && <p role="alert" className="rd-auth__error"><Icon name="alert" size={16} />{error}</p>}
      {result && (
        <p role="status" className={`rd-compose__result ${result.status === "SUPPRESSED" ? "bad" : "ok"}`}>
          {result.status === "SUPPRESSED" ? `Not sent: ${result.reason ?? "no consent"}.` : result.status === "QUEUED" ? "Sending now." : "Sent."} <em>{result.text}</em>
        </p>
      )}
      <button type="submit" className="rd-btn rd-btn--primary" disabled={!canSend}>{busy ? "Sending…" : "Send text"}</button>
    </form>
  );
}

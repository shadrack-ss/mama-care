import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { BROADCAST_MAX, findBlockedSmsWord } from "@mama-care/shared";
import { uuidv7 } from "uuidv7";
import { api } from "../api";
import { Icon } from "./Icon";

/** Ready-made wordings to start from. Tap one, change it if you like, or write your own. None mentions health. */
const IDEAS = [
  "Antenatal clinic is open this Tuesday. Please come with your card.",
  "Please remember your next antenatal visit. We want to see you and your baby.",
  "The clinic is closed on {date}. We open again the next day.",
  "New: mothers can now ask questions in the Community tab of the MamaCare app.",
];

/**
 * One text to every mother at this facility who has a phone and agreed to texts. Type or pick a wording, see exactly what will be sent
 * and how many mothers it reaches, then confirm. Medical words are caught while typing; the server refuses them too.
 */
export function TextAllMothers({ facilityId, onClose }: { facilityId: string; onClose: () => void }) {
  const qc = useQueryClient();
  const aud = useQuery({ queryKey: ["audience", facilityId], queryFn: () => api.broadcastAudience(facilityId), gcTime: 0 });
  const [text, setText] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [key] = useState(() => uuidv7());
  const [error, setError] = useState("");
  const send = useMutation({
    mutationFn: () => api.broadcast({ idemKey: key, facilityId, text: text.trim() }),
    onError: (e) => { setError(e instanceof Error ? e.message : "Could not send"); setConfirm(false); },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["audience"] }); },
  });

  const a = aud.data;
  const blocked = findBlockedSmsWord(text);
  const left = a ? a.dailyLimit - a.sentToday : 0;
  const ready = !!a && a.willReceive > 0 && left > 0 && text.trim().length > 0 && !blocked && text.length <= BROADCAST_MAX;
  const preview = `MamaCare (${a?.facilityName ?? "your clinic"}): ${text.trim() || "…"}`;

  if (send.data) {
    const d = send.data;
    return (
      <section className="rd-card rd-bc">
        <div className="rd-card__body">
          <h3><Icon name="check" size={18} /> {d.sent} {d.sent === 1 ? "mother" : "mothers"} will get this text</h3>
          <p className="rd-bc__preview">{d.text}</p>
          <p className="rd-muted">
            {d.mode === "live" ? "Sent through the SMS gateway. In a demo, only numbers on the allow-list receive a real text; the rest are recorded in each mother's Messages tab."
              : "Recorded in each mother's Messages tab. No real text left in this environment."}
            {d.notSent > 0 && ` ${d.notSent} ${d.notSent === 1 ? "mother was" : "mothers were"} left out (no phone, or no agreement to texts).`}
          </p>
          <div className="rd-edit__act"><button type="button" className="rd-btn rd-btn--primary" onClick={onClose}>Done</button></div>
        </div>
      </section>
    );
  }

  return (
    <section className="rd-card rd-bc">
      <div className="rd-card__head"><div><h3>Text all mothers</h3><p className="rd-muted">One short message to every mother at {a?.facilityName ?? "this facility"} who agreed to texts.</p></div></div>
      <div className="rd-card__body">
        {aud.isPending && <p className="rd-muted">Counting mothers…</p>}
        {a && (
          <p className="rd-bc__count">
            <strong>{a.willReceive}</strong> of {a.total} mothers will get it.
            {a.noConsent + a.noPhone > 0 && <span className="rd-muted"> {a.noPhone > 0 && `${a.noPhone} have no phone`}{a.noPhone > 0 && a.noConsent > 0 && ", "}{a.noConsent > 0 && `${a.noConsent} have not agreed to texts`}: left out.</span>}
          </p>
        )}
        <div className="rd-bc__ideas" aria-label="Ideas">
          {IDEAS.map((i) => <button key={i} type="button" onClick={() => { setText(i); setConfirm(false); setError(""); }}>{i.length > 44 ? `${i.slice(0, 44)}…` : i}</button>)}
        </div>
        <label className="rd-bc__field">Your message
          <textarea rows={3} maxLength={BROADCAST_MAX} value={text} onChange={(e) => { setText(e.target.value); setConfirm(false); setError(""); }} placeholder="Type here, or tap an idea above" autoFocus />
          <small className={blocked ? "bad" : ""}>{blocked ? `Take out "${blocked}". A text cannot mention health or results.` : `${text.length}/${BROADCAST_MAX}. Do not write names or anything about her health.`}</small>
        </label>
        <div className="rd-bc__phone" aria-label="What mothers will see"><small>What each mother sees</small><p>{preview}</p></div>
        {a && left <= 0 && <p role="alert" className="rd-auth__error"><Icon name="alert" size={16} />This facility has sent {a.dailyLimit} texts to everyone today. Try again tomorrow.</p>}
        {a && a.willReceive === 0 && <p role="alert" className="rd-auth__error"><Icon name="alert" size={16} />No mother here has a phone number and has agreed to texts.</p>}
        {error && <p role="alert" className="rd-auth__error"><Icon name="alert" size={16} />{error}</p>}
        <div className="rd-edit__act">
          <button type="button" className="rd-btn rd-btn--outline" onClick={onClose}>Cancel</button>
          {!confirm
            ? <button type="button" className="rd-btn rd-btn--primary" disabled={!ready} onClick={() => setConfirm(true)}><Icon name="bell" size={16} />Send to {a?.willReceive ?? "all"} mothers</button>
            : <button type="button" className="rd-btn rd-btn--primary" disabled={send.isPending} onClick={() => send.mutate()}>{send.isPending ? "Sending…" : `Yes, send to ${a!.willReceive} mothers now`}</button>}
        </div>
        {confirm && !send.isPending && <p className="rd-muted rd-bc__warn">This cannot be taken back. {a && `${left} of ${a.dailyLimit} texts to everyone left today.`}</p>}
      </div>
    </section>
  );
}

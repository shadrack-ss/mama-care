import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../api";

const when = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const HOW = { MOTHER: "You agreed", KIN: "A family member agreed for you", EMERGENCY: "Opened in an emergency" } as const;

/** The mother sees which facilities can read her record, and ends any of them. */
export function RecordAccessCard() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["family-access"], queryFn: () => api.familyAccess(), refetchInterval: 10_000 });
  const stop = useMutation({ mutationFn: (id: string) => api.familyRevokeAccess(id), onSuccess: () => void qc.invalidateQueries({ queryKey: ["family-access"] }) });
  const grants = q.data?.grants ?? [];
  return (
    <div className="fcard">
      <strong>Who can read my records</strong>
      <small className="muted" style={{ display: "block" }}>If you move to another clinic, they can ask your permission to read your history.</small>
      {grants.length === 0 && <p className="muted" style={{ margin: "10px 0 0" }}>No other clinic can read your records.</p>}
      {grants.map((g) => (
        <div className="toggle-row" key={g.id}>
          <span>
            <strong>{g.facilityName}</strong>
            <small className="muted" style={{ display: "block" }}>{HOW[g.consentBy]} · until {when(g.expiresAt)} · opened {g.viewCount} time{g.viewCount === 1 ? "" : "s"}{g.includeSensitive ? " · includes HIV and syphilis results" : ""}</small>
          </span>
          <button className="stop-share" style={{ width: "auto", minHeight: 36 }} disabled={stop.isPending}
            onClick={() => { if (window.confirm(`Stop ${g.facilityName} from reading your records?`)) stop.mutate(g.id); }}>Stop</button>
        </div>
      ))}
    </div>
  );
}

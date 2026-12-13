import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { DANGER_BANNER, REPORT_REASONS, type CommunityPostWire, type CommunityReplyWire, type CommunityReportItemWire, type CommunityRoomWire, type ReportReason } from "@mama-care/shared";
import { uuidv7 } from "uuidv7";
import { api } from "../api";
import "./community.css";

type View = { name: "list" } | { name: "thread"; id: string } | { name: "ask" } | { name: "notices" } | { name: "reports" };
type Sort = "new" | "top" | "unanswered";
const REASON_LABEL: Record<ReportReason, string> = { SPAM: "Spam or selling", MEDICAL_ADVICE: "Unsafe medical advice", PERSONAL_INFO: "Shares personal information", ABUSE: "Rude or abusive", OTHER: "Something else" };

function timeAgo(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 90) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  if (s < 86400 * 30) return `${Math.round(s / 86400)} d ago`;
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}
const err = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong");

function Who({ a }: { a: CommunityPostWire["author"] }) {
  return (
    <span className={`cm-who ${a.verified ? "cm-who--staff" : ""}`}>
      <b>{a.name}</b>
      {a.verified && <span className="cm-badge">{a.kind === "CLINICAL" ? "Doctor" : "Nurse"}<span aria-hidden="true"> ✓</span></span>}
      {a.facilityName && <span className="cm-fac"> · {a.facilityName}</span>}
    </span>
  );
}

function Danger() {
  return <div className="cm-danger" role="alert"><b>This may be an emergency.</b> {DANGER_BANNER}</div>;
}

function Votes({ score, mine, disabled, onVote }: { score: number; mine: -1 | 0 | 1; disabled: boolean; onVote: (v: -1 | 0 | 1) => void }) {
  return (
    <div className="cm-votes" aria-label={`Score ${score}`}>
      <button type="button" disabled={disabled} className={mine === 1 ? "on" : ""} aria-label="Helpful" aria-pressed={mine === 1} onClick={() => onVote(mine === 1 ? 0 : 1)}>▲</button>
      <span>{score}</span>
      <button type="button" disabled={disabled} className={mine === -1 ? "on down" : ""} aria-label="Not helpful" aria-pressed={mine === -1} onClick={() => onVote(mine === -1 ? 0 : -1)}>▼</button>
    </div>
  );
}

/**
 * The community (contract v2.9). One screen for mothers (inside the phone app) and for nurses and doctors (in the staff desk).
 * Mothers appear only as a handle. Nobody's badge is chosen here: the server says who is a nurse or doctor. Next of kin read only.
 */
export function Community({ staff = false }: { staff?: boolean }) {
  const qc = useQueryClient();
  const [view, setView] = useState<View>({ name: "list" });
  const [room, setRoom] = useState("");
  const [sort, setSort] = useState<Sort>("new");
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  useEffect(() => { const t = setTimeout(() => setSearch(q.trim()), 300); return () => clearTimeout(t); }, [q]);

  const me = useQuery({ queryKey: ["community", "me"], queryFn: () => api.communityMe(), refetchInterval: 20_000 });
  const rooms = useQuery({ queryKey: ["community", "rooms"], queryFn: () => api.communityRooms(), staleTime: 30_000 });
  const reports = useQuery({ queryKey: ["community", "reports"], queryFn: () => api.communityReports(), enabled: !!me.data?.canModerate, refetchInterval: 20_000 });
  const posts = useQuery({ queryKey: ["community", "posts", room, sort, search], queryFn: () => api.communityPosts({ room: room || undefined, sort, q: search || undefined }), refetchInterval: 20_000, enabled: view.name === "list" });
  const refresh = () => void qc.invalidateQueries({ queryKey: ["community"] });
  const roomName = (id: string) => rooms.data?.find((r) => r.id === id)?.name ?? "";
  const m = me.data;

  if (me.isError) return <div className="cm"><p className="cm-empty" role="alert">The community is not available right now. {err(me.error)}</p></div>;
  if (!m) return <div className="cm"><p className="cm-empty">Loading the community…</p></div>;

  const vote = async (type: "POST" | "REPLY", id: string, v: -1 | 0 | 1) => { try { await (type === "POST" ? api.communityVotePost(id, v) : api.communityVoteReply(id, v)); refresh(); } catch (e) { alert(err(e)); } };

  return (
    <div className="cm">
      <header className="cm-head">
        <div>
          <p>{m.kind === "MOTHER" ? <>You are <b>{m.handle}</b> here. Nobody sees your name.</> : staff ? "Mothers ask, you answer. Your replies show your role." : "You can read what mothers share. Only she can write."}</p>
        </div>
        <div className="cm-head__act">
          {m.kind === "MOTHER" && <button type="button" className="cm-bell" onClick={() => setView({ name: "notices" })} aria-label={`Replies${m.unreadNotices ? `, ${m.unreadNotices} new` : ""}`}>Replies{m.unreadNotices > 0 && <span className="cm-count">{m.unreadNotices}</span>}</button>}
          {m.canModerate && <button type="button" className={`cm-bell ${view.name === "reports" ? "on" : ""}`} onClick={() => setView(view.name === "reports" ? { name: "list" } : { name: "reports" })}>Reports{(reports.data?.length ?? 0) > 0 && <span className="cm-count">{reports.data!.length}</span>}</button>}
          {m.canPost && view.name !== "ask" && <button type="button" className="cm-btn cm-btn--primary" onClick={() => setView({ name: "ask" })}>{m.kind === "MOTHER" ? "Ask a question" : "Start a topic"}</button>}
        </div>
      </header>

      {view.name === "list" && (
        <>
          <div className="cm-tools">
            <input type="search" className="cm-search" placeholder="Search questions" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search the community" />
            <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Sort">
              <option value="new">Newest</option><option value="top">Most helpful</option><option value="unanswered">Not answered yet</option>
            </select>
          </div>
          <div className="cm-rooms" role="tablist" aria-label="Rooms">
            <button type="button" role="tab" aria-selected={!room} className={!room ? "on" : ""} onClick={() => setRoom("")}>All</button>
            {rooms.data?.map((r: CommunityRoomWire) => (
              <button key={r.id} type="button" role="tab" aria-selected={room === r.slug} className={room === r.slug ? "on" : ""} onClick={() => setRoom(r.slug)}>{r.name}{r.hostRole && <i title="Hosted by nurses and doctors"> ✓</i>}</button>
            ))}
          </div>
          {room && <p className="cm-roomdesc">{rooms.data?.find((r) => r.slug === room)?.description}</p>}
          {posts.isPending && <p className="cm-empty">Loading…</p>}
          {posts.isError && <p className="cm-empty" role="alert">{err(posts.error)}</p>}
          {posts.data?.items.length === 0 && <p className="cm-empty">{search ? "Nothing matches that search." : "No questions here yet."}{m.canPost && " Be the first to ask."}</p>}
          <ul className="cm-list">
            {posts.data?.items.map((p) => (
              <li key={p.id} className={`cm-card ${p.status !== "VISIBLE" ? "cm-card--" + p.status.toLowerCase() : ""}`}>
                <Votes score={p.score} mine={p.myVote} disabled={!m.canPost || p.mine} onVote={(v) => void vote("POST", p.id, v)} />
                <button type="button" className="cm-card__main" onClick={() => setView({ name: "thread", id: p.id })}>
                  <span className="cm-room">{roomName(p.roomId)}</span>
                  <strong>{p.title}</strong>
                  {p.body && <span className="cm-snip">{p.body.length > 140 ? `${p.body.slice(0, 140)}…` : p.body}</span>}
                  <span className="cm-meta"><Who a={p.author} /> · {timeAgo(p.createdAt)} · {p.replyCount} {p.replyCount === 1 ? "reply" : "replies"}
                    {p.answeredByStaff && <span className="cm-answered"> · ✓ Answered by a nurse or doctor</span>}
                    {p.status === "COLLAPSED" && <span className="cm-flag"> · Under review</span>}
                    {p.status === "HIDDEN" && <span className="cm-flag"> · Hidden</span>}
                    {p.reportCount ? <span className="cm-flag"> · {p.reportCount} report{p.reportCount > 1 ? "s" : ""}</span> : null}
                  </span>
                  {p.dangerSign && <span className="cm-dangerchip">May be an emergency</span>}
                </button>
              </li>
            ))}
          </ul>
          {posts.data?.nextCursor && <p className="cm-more">Showing the latest 20. Narrow with search or a room.</p>}
        </>
      )}

      {view.name === "ask" && <Ask rooms={rooms.data ?? []} defaultRoom={room} mother={m.kind === "MOTHER"} onCancel={() => setView({ name: "list" })} onPosted={(id) => { refresh(); setView({ name: "thread", id }); }} />}
      {view.name === "thread" && <Thread id={view.id} canPost={m.canPost} canModerate={m.canModerate} roomName={roomName} onBack={() => { setView({ name: "list" }); refresh(); }} onVote={vote} refresh={refresh} />}
      {view.name === "notices" && <Notices onOpen={(id) => setView({ name: "thread", id })} onBack={() => { setView({ name: "list" }); refresh(); }} />}
      {view.name === "reports" && <Reports items={reports.data ?? []} loading={reports.isPending} refresh={refresh} onOpen={(id) => setView({ name: "thread", id })} />}
    </div>
  );
}

function useDraftCheck(text: string) {
  const [res, setRes] = useState<{ dangerSign: boolean; labels: string[]; blocked: string | null } | null>(null);
  useEffect(() => {
    if (text.trim().length < 3) { setRes(null); return; }
    let live = true;
    const t = setTimeout(() => { api.communityCheck(text).then((r) => live && setRes(r)).catch(() => undefined); }, 350);
    return () => { live = false; clearTimeout(t); };
  }, [text]);
  return res;
}

function Ask({ rooms, defaultRoom, mother, onCancel, onPosted }: { rooms: CommunityRoomWire[]; defaultRoom: string; mother: boolean; onCancel: () => void; onPosted: (id: string) => void }) {
  const [roomId, setRoomId] = useState(rooms.find((r) => r.slug === defaultRoom)?.id ?? rooms.find((r) => r.hostRole)?.id ?? rooms[0]?.id ?? "");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [error, setError] = useState("");
  const [key] = useState(() => uuidv7());
  const check = useDraftCheck(`${title}\n${body}`);
  const send = useMutation({ mutationFn: () => api.communityCreatePost({ idemKey: key, roomId, title: title.trim(), body: body.trim() }), onSuccess: (p) => onPosted(p.id), onError: (e) => setError(err(e)) });
  const ok = title.trim().length >= 3 && body.trim().length >= 1 && !!roomId && !check?.blocked && !send.isPending;
  return (
    <form className="cm-form" onSubmit={(e) => { e.preventDefault(); setError(""); send.mutate(); }}>
      <h3>{mother ? "Ask the community" : "Start a topic"}</h3>
      <label>Room<select value={roomId} onChange={(e) => setRoomId(e.target.value)}>{rooms.map((r) => <option key={r.id} value={r.id}>{r.name}{r.hostRole ? " (nurses answer)" : ""}</option>)}</select></label>
      <label>Your question<input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} placeholder="In a few words" /></label>
      <label>More detail<textarea rows={5} value={body} onChange={(e) => setBody(e.target.value)} maxLength={2000} placeholder="What would you like to know?" /><small>{body.length}/2000</small></label>
      <p className="cm-hint">{mother ? <>Everyone here sees your question under your handle. Do not write your name, phone number or where you live. <b>This is not a place for emergencies.</b></> : "Do not include a mother's name, phone number or details from her record."}</p>
      {check?.dangerSign && <Danger />}
      {check?.blocked && <p className="cm-blocked" role="alert">{check.blocked}</p>}
      {error && <p className="cm-blocked" role="alert">{error}</p>}
      <div className="cm-form__act"><button type="button" className="cm-btn" onClick={onCancel}>Cancel</button><button type="submit" className="cm-btn cm-btn--primary" disabled={!ok}>{send.isPending ? "Posting…" : "Post"}</button></div>
    </form>
  );
}

function Thread({ id, canPost, canModerate, roomName, onBack, onVote, refresh }: {
  id: string; canPost: boolean; canModerate: boolean; roomName: (id: string) => string; onBack: () => void;
  onVote: (type: "POST" | "REPLY", id: string, v: -1 | 0 | 1) => Promise<void>; refresh: () => void;
}) {
  const t = useQuery({ queryKey: ["community", "thread", id], queryFn: () => api.communityThread(id), refetchInterval: 10_000 });
  const [reply, setReply] = useState("");
  const [parent, setParent] = useState<CommunityReplyWire | null>(null);
  const [error, setError] = useState("");
  const [key, setKey] = useState(() => uuidv7());
  const check = useDraftCheck(reply);
  const send = useMutation({
    mutationFn: () => api.communityReply(id, { idemKey: key, body: reply.trim(), ...(parent ? { parentId: parent.id } : {}) }),
    onSuccess: () => { setReply(""); setParent(null); setKey(uuidv7()); setError(""); refresh(); },
    onError: (e) => setError(err(e)),
  });
  const kids = useMemo(() => {
    const by = new Map<string, CommunityReplyWire[]>();
    for (const r of t.data?.replies ?? []) if (r.parentId) by.set(r.parentId, [...(by.get(r.parentId) ?? []), r]);
    return by;
  }, [t.data]);
  if (t.isPending) return <p className="cm-empty">Loading…</p>;
  if (t.isError) return <><button type="button" className="cm-back" onClick={onBack}>‹ Back</button><p className="cm-empty" role="alert">{err(t.error)}</p></>;
  const { post, replies } = t.data;
  const tops = replies.filter((r) => !r.parentId);
  return (
    <div className="cm-thread">
      <button type="button" className="cm-back" onClick={onBack}>‹ Back to the community</button>
      <article className={`cm-post ${post.status !== "VISIBLE" ? "cm-post--" + post.status.toLowerCase() : ""}`}>
        <Votes score={post.score} mine={post.myVote} disabled={!canPost || post.mine} onVote={(v) => void onVote("POST", post.id, v)} />
        <div className="cm-post__main">
          <span className="cm-room">{roomName(post.roomId)}</span>
          <h3>{post.title}</h3>
          <p className="cm-meta"><Who a={post.author} /> · {timeAgo(post.createdAt)}</p>
          {post.status === "HIDDEN" && <p className="cm-flagbox">Hidden by a moderator{post.hiddenReason ? `: ${post.hiddenReason}` : ""}</p>}
          {post.status === "COLLAPSED" && <p className="cm-flagbox">Several people reported this. It is under review.</p>}
          {post.dangerSign && <Danger />}
          {post.body && <p className="cm-body">{post.body}</p>}
          <Actions type="POST" id={post.id} mine={post.mine} status={post.status} canPost={canPost} canModerate={canModerate} onDone={refresh} onDeleted={onBack} />
        </div>
      </article>
      <h4 className="cm-h4">{post.replyCount} {post.replyCount === 1 ? "reply" : "replies"}</h4>
      {tops.length === 0 && <p className="cm-empty">No replies yet.</p>}
      <ul className="cm-replies">
        {tops.map((r) => (
          <li key={r.id}>
            <Reply r={r} canPost={canPost} canModerate={canModerate} onVote={onVote} onReply={() => setParent(r)} refresh={refresh} />
            {(kids.get(r.id) ?? []).length > 0 && <ul className="cm-kids">{kids.get(r.id)!.map((k) => <li key={k.id}><Reply r={k} canPost={canPost} canModerate={canModerate} onVote={onVote} refresh={refresh} /></li>)}</ul>}
          </li>
        ))}
      </ul>
      {canPost && post.status !== "HIDDEN" && (
        <form className="cm-form cm-form--reply" onSubmit={(e) => { e.preventDefault(); setError(""); send.mutate(); }}>
          {parent && <p className="cm-replying">Replying to <b>{parent.author.name}</b> <button type="button" onClick={() => setParent(null)}>Cancel</button></p>}
          <textarea rows={3} value={reply} onChange={(e) => setReply(e.target.value)} maxLength={1000} placeholder={canModerate ? "Write your answer. It shows your role." : "Write a kind, helpful reply"} aria-label="Your reply" />
          {check?.dangerSign && <Danger />}
          {check?.blocked && <p className="cm-blocked" role="alert">{check.blocked}</p>}
          {error && <p className="cm-blocked" role="alert">{error}</p>}
          <div className="cm-form__act"><button type="submit" className="cm-btn cm-btn--primary" disabled={!reply.trim() || !!check?.blocked || send.isPending}>{send.isPending ? "Sending…" : "Reply"}</button></div>
        </form>
      )}
    </div>
  );
}

function Reply({ r, canPost, canModerate, onVote, onReply, refresh }: {
  r: CommunityReplyWire; canPost: boolean; canModerate: boolean; onVote: (type: "POST" | "REPLY", id: string, v: -1 | 0 | 1) => Promise<void>; onReply?: () => void; refresh: () => void;
}) {
  return (
    <div className={`cm-reply ${r.author.verified ? "cm-reply--staff" : ""} ${r.status !== "VISIBLE" ? "cm-reply--" + r.status.toLowerCase() : ""}`}>
      <Votes score={r.score} mine={r.myVote} disabled={!canPost || r.mine} onVote={(v) => void onVote("REPLY", r.id, v)} />
      <div className="cm-reply__main">
        <p className="cm-meta"><Who a={r.author} /> · {timeAgo(r.createdAt)}{r.status === "COLLAPSED" && <span className="cm-flag"> · Under review</span>}{r.reportCount ? <span className="cm-flag"> · {r.reportCount} report{r.reportCount > 1 ? "s" : ""}</span> : null}</p>
        {r.status === "HIDDEN" && <p className="cm-flagbox">Hidden by a moderator{r.hiddenReason ? `: ${r.hiddenReason}` : ""}</p>}
        {r.dangerSign && <Danger />}
        {r.body && <p className="cm-body">{r.body}</p>}
        <div className="cm-actions">
          {onReply && canPost && r.status !== "HIDDEN" && <button type="button" onClick={onReply}>Reply</button>}
          <Actions type="REPLY" id={r.id} mine={r.mine} status={r.status} canPost={canPost} canModerate={canModerate} onDone={refresh} onDeleted={refresh} inline />
        </div>
      </div>
    </div>
  );
}

/** Delete (yours), report (anyone who can write), hide or restore (staff). */
function Actions({ type, id, mine, status, canPost, canModerate, onDone, onDeleted, inline }: {
  type: "POST" | "REPLY"; id: string; mine: boolean; status: string; canPost: boolean; canModerate: boolean; onDone: () => void; onDeleted: () => void; inline?: boolean;
}) {
  const [open, setOpen] = useState<null | "report" | "hide">(null);
  const [reason, setReason] = useState<ReportReason>("SPAM");
  const [why, setWhy] = useState("");
  const [msg, setMsg] = useState("");
  const run = async (fn: () => Promise<void>, done?: string) => { try { await fn(); setOpen(null); setWhy(""); setMsg(done ?? ""); onDone(); } catch (e) { setMsg(err(e)); } };
  return (
    <div className={inline ? "cm-actions__in" : "cm-actions"}>
      {mine && canPost && <button type="button" onClick={() => { if (confirm("Delete this? This cannot be undone.")) void run(async () => { await (type === "POST" ? api.communityDeletePost(id) : api.communityDeleteReply(id)); onDeleted(); }); }}>Delete</button>}
      {!mine && canPost && <button type="button" onClick={() => setOpen(open === "report" ? null : "report")}>Report</button>}
      {canModerate && status !== "HIDDEN" && <button type="button" onClick={() => setOpen(open === "hide" ? null : "hide")}>Hide</button>}
      {canModerate && status === "HIDDEN" && <button type="button" onClick={() => void run(() => api.communityModerate(type, id, { action: "UNHIDE" }), "Restored")}>Restore</button>}
      {canModerate && status === "COLLAPSED" && <button type="button" onClick={() => void run(() => api.communityModerate(type, id, { action: "DISMISS" }), "Kept")}>Keep it</button>}
      {open === "report" && (
        <span className="cm-inline">
          <select value={reason} onChange={(e) => setReason(e.target.value as ReportReason)} aria-label="Why are you reporting this?">{REPORT_REASONS.map((r) => <option key={r} value={r}>{REASON_LABEL[r]}</option>)}</select>
          <button type="button" className="cm-btn cm-btn--small" onClick={() => void run(() => api.communityReport(type, id, { reason }), "Thank you. A moderator will look at it.")}>Send report</button>
        </span>
      )}
      {open === "hide" && (
        <span className="cm-inline">
          <input value={why} onChange={(e) => setWhy(e.target.value)} placeholder="Reason, shown to the author" maxLength={200} aria-label="Reason for hiding" />
          <button type="button" className="cm-btn cm-btn--small" disabled={why.trim().length < 3} onClick={() => void run(() => api.communityModerate(type, id, { action: "HIDE", reason: why.trim() }), "Hidden")}>Hide</button>
        </span>
      )}
      {msg && <span className="cm-note" role="status">{msg}</span>}
    </div>
  );
}

function Notices({ onOpen, onBack }: { onOpen: (id: string) => void; onBack: () => void }) {
  const q = useQuery({ queryKey: ["community", "notices"], queryFn: () => api.communityNotices() });
  useEffect(() => { if (q.data && q.data.unread > 0) void api.communityReadNotices(); }, [q.data]);
  return (
    <div>
      <button type="button" className="cm-back" onClick={onBack}>‹ Back to the community</button>
      <h3>Replies to you</h3>
      {q.data?.items.length === 0 && <p className="cm-empty">Nothing yet. When someone answers you, it shows here.</p>}
      <ul className="cm-notices">
        {q.data?.items.map((n) => (
          <li key={n.id} className={n.read ? "" : "new"}>
            <button type="button" onClick={() => onOpen(n.postId)}><span>{n.text}</span><small>{timeAgo(n.at)}{n.kind === "STAFF_REPLY" ? " · nurse or doctor" : ""}</small></button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Reports({ items, loading, refresh, onOpen }: { items: CommunityReportItemWire[]; loading: boolean; refresh: () => void; onOpen: (postId: string) => void }) {
  return (
    <div>
      <h3>Reported posts and replies</h3>
      <p className="cm-hint">Three reports fold a post for everyone until you decide. Hiding tells the author why. Every decision is recorded without the text.</p>
      {loading && <p className="cm-empty">Loading…</p>}
      {!loading && items.length === 0 && <p className="cm-empty">Nothing waiting. Nothing has been reported.</p>}
      <ul className="cm-list">
        {items.map((r) => (
          <li key={r.targetId} className="cm-card cm-card--report">
            <div className="cm-card__main">
              <span className="cm-room">{r.targetType === "POST" ? "Post" : "Reply on"}: {r.postTitle}</span>
              <p className="cm-body">{r.body}</p>
              <span className="cm-meta"><Who a={r.author} /> · {r.reportCount} report{r.reportCount > 1 ? "s" : ""}: {r.reasons.map((x) => REASON_LABEL[x as ReportReason] ?? x).join(", ")}</span>
              <div className="cm-actions"><button type="button" onClick={() => onOpen(r.postId)}>Open thread</button><Actions type={r.targetType} id={r.targetId} mine={false} status={r.status === "COLLAPSED" ? "COLLAPSED" : r.status} canPost={false} canModerate onDone={refresh} onDeleted={refresh} inline /></div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

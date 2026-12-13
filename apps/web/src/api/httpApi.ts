import { ROUTES, assertContract, type RouteKey } from "@mama-care/shared";
import type { WireApi } from "./wire";

/** Thrown for any non-2xx answer. `code` and `message` come from the server's error body. */
export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

type ErrorBody = { error?: { code?: string; message?: string; issues?: { path?: string; message?: string }[] } | string; message?: string | string[]; code?: string };
/** The server answers `{ error: { code, message, issues? } }`; older or framework errors use `message` at the top. Never "[object Object]". */
export function errorMessage(data: unknown, status: number): string {
  const e = (data && typeof data === "object" ? data : {}) as ErrorBody;
  const inner = e.error && typeof e.error === "object" ? e.error : undefined;
  const issues = inner?.issues?.map((i) => i.message).filter(Boolean).join("; ");
  const top = Array.isArray(e.message) ? e.message.join(", ") : e.message;
  const text = (inner?.message && issues && inner.message === "Request does not match the contract" ? issues : inner?.message) ?? top ?? (typeof e.error === "string" ? e.error : undefined);
  return text && typeof text === "string" ? text : `Request failed (${status})`;
}
function errorCode(data: unknown): string | undefined {
  const e = (data && typeof data === "object" ? data : {}) as ErrorBody;
  return (e.error && typeof e.error === "object" ? e.error.code : undefined) ?? e.code;
}

/** The access token lives in this tab's session storage (gone when the tab closes), so a refresh keeps you signed in. */
const REMEMBER = import.meta.env.VITE_REMEMBER_TAB !== "false";
const TOKEN_KEY = "mc.token";
let memoryToken: string | null = null;
export const accessToken = {
  get(): string | null {
    if (memoryToken) return memoryToken;
    try { return REMEMBER ? sessionStorage.getItem(TOKEN_KEY) : null; } catch { return null; }
  },
  set(t: string | null) {
    memoryToken = t;
    try { if (REMEMBER && t) sessionStorage.setItem(TOKEN_KEY, t); else sessionStorage.removeItem(TOKEN_KEY); } catch { /* storage blocked */ }
  },
};

/**
 * The real backend: `WireApi` over fetch. The access token (kept for this tab only, see above) is sent as
 * `Authorization: Bearer`. In dev builds every response is checked against the shared contract,
 * so a backend that drifts from it fails loudly here instead of corrupting the screens.
 */
export function httpWireApi(baseUrl: string): WireApi {
  const base = baseUrl.replace(/\/+$/, "");

  async function call<T>(route: RouteKey, path: string, body?: unknown): Promise<T> {
    const method = route.split(" ")[0]!;
    const res = await fetch(`${base}${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(accessToken.get() ? { Authorization: `Bearer ${accessToken.get()}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data: unknown = undefined;
    try { data = text ? JSON.parse(text) : undefined; } catch { /* non-JSON error page */ }
    if (!res.ok) {
      throw new ApiError(res.status, errorMessage(data, res.status), errorCode(data));
    }
    if (import.meta.env.DEV && route in ROUTES) assertContract(route, "response", data);
    return data as T;
  }

  const e = encodeURIComponent;
  const post = <T>(route: RouteKey, path: string, body: unknown = {}) => call<T>(route, path, body);

  return {
    login: async (req) => {
      const r = await post<Awaited<ReturnType<WireApi["login"]>>>("POST /auth/login", "/auth/login", req);
      accessToken.set(r.accessToken);
      return r;
    },
    me: () => call("GET /me", "/me"),
    logout: async () => {
      try { return await post<{ ok: true }>("POST /auth/logout", "/auth/logout"); } finally { accessToken.set(null); }
    },
    listMothers: () => call("GET /mothers", "/mothers"),
    listReferrals: () => call("GET /referrals", "/referrals"),
    getReferral: (id) => call("GET /referrals/:id", `/referrals/${e(id)}`),
    createReferral: (req) => post("POST /referrals", "/referrals", req),
    acknowledge: (id) => post("POST /referrals/:id/acknowledge", `/referrals/${e(id)}/acknowledge`),
    arrive: (id) => post("POST /referrals/:id/arrive", `/referrals/${e(id)}/arrive`),
    close: (id, req) => post("POST /referrals/:id/close", `/referrals/${e(id)}/close`, req),
    cancelReferral: (id, req) => post("POST /referrals/:id/cancel", `/referrals/${e(id)}/cancel`, req),
    amendReferral: (id, req) => call("PUT /referrals/:id", `/referrals/${e(id)}`, req),
    saveVisit: (motherId, req) => post("POST /mothers/:id/visits", `/mothers/${e(motherId)}/visits`, req),
    communityMe: () => call("GET /community/me", "/community/me"),
    communityRooms: () => call("GET /community/rooms", "/community/rooms"),
    communityPosts: (q) => {
      const qs = new URLSearchParams(Object.entries(q).filter(([, v]) => v) as [string, string][]).toString();
      return call("GET /community/posts", `/community/posts${qs ? `?${qs}` : ""}`);
    },
    communityThread: (id) => call("GET /community/posts/:id", `/community/posts/${e(id)}`),
    communityCreatePost: (req) => post("POST /community/posts", "/community/posts", req),
    communityDeletePost: async (id) => { await call("DELETE /community/posts/:id", `/community/posts/${e(id)}`); },
    communityReply: (postId, req) => post("POST /community/posts/:id/replies", `/community/posts/${e(postId)}/replies`, req),
    communityDeleteReply: async (id) => { await call("DELETE /community/replies/:id", `/community/replies/${e(id)}`); },
    communityVotePost: (id, value) => call("PUT /community/posts/:id/vote", `/community/posts/${e(id)}/vote`, { value }),
    communityVoteReply: (id, value) => call("PUT /community/replies/:id/vote", `/community/replies/${e(id)}/vote`, { value }),
    communityReport: async (type, id, req) => {
      if (type === "POST") await post("POST /community/posts/:id/report", `/community/posts/${e(id)}/report`, req);
      else await post("POST /community/replies/:id/report", `/community/replies/${e(id)}/report`, req);
    },
    communityCheck: (text) => post("POST /community/check", "/community/check", { text }),
    communityNotices: () => call("GET /community/notices", "/community/notices"),
    communityReadNotices: async () => { await post("POST /community/notices/read", "/community/notices/read", {}); },
    communityReports: () => call("GET /community/reports", "/community/reports"),
    communityModerate: async (type, id, req) => {
      if (type === "POST") await post("POST /community/posts/:id/moderate", `/community/posts/${e(id)}/moderate`, req);
      else await post("POST /community/replies/:id/moderate", `/community/replies/${e(id)}/moderate`, req);
    },
    broadcastAudience: (facilityId) => call("GET /messages/audience", `/messages/audience?facilityId=${e(facilityId)}`),
    broadcast: (req) => post("POST /messages/broadcast", "/messages/broadcast", req),
    messageRecipients: (motherId) => call("GET /mothers/:id/recipients", `/mothers/${e(motherId)}/recipients`),
    sendMessage: (motherId, req) => post("POST /mothers/:id/messages", `/mothers/${e(motherId)}/messages`, req),
    listMessages: (motherId) => call("GET /mothers/:id/messages", `/mothers/${e(motherId)}/messages`),
    resetDemo: () => post("POST /admin/demo/reset", "/admin/demo/reset"),
    registerMother: (req) => post("POST /mothers", "/mothers", req),
    motherProfile: (id) => call("GET /mothers/:id/profile", `/mothers/${e(id)}/profile`),
    updateMother: (id, req) => call("PUT /mothers/:id", `/mothers/${e(id)}`, req),
    duplicateCheck: (req) => post("POST /mothers/duplicate-check", "/mothers/duplicate-check", req),
    adminDashboard: () => call("GET /admin/dashboard", "/admin/dashboard"),
    adminUsers: () => call("GET /admin/users", "/admin/users"),
    inviteUser: (req) => post("POST /admin/users", "/admin/users", req),
    resetPassphrase: (id) => post("POST /admin/users/:id/reset", `/admin/users/${e(id)}/reset`),
    changePassphrase: (req) => post("POST /auth/passphrase", "/auth/passphrase", req),
    getChain: (facilityId, type) => call("GET /admin/chains/:facilityId/:type", `/admin/chains/${e(facilityId)}/${e(type)}`),
    saveChain: (chain) => call("PUT /admin/chains/:facilityId/:type", `/admin/chains/${e(chain.facilityId)}/${e(chain.type)}`, chain),
    adminAudit: () => call("GET /admin/audit", "/admin/audit"),
    homeSummary: () => call("GET /home/summary", "/home/summary"),
    getFlag: (id) => call("GET /flags/:id", `/flags/${e(id)}`),
    acknowledgeFlag: (id) => post("POST /flags/:id/acknowledge", `/flags/${e(id)}/acknowledge`),
    recordObservation: (motherId, req) => post("POST /mothers/:id/observations", `/mothers/${e(motherId)}/observations`, req),
    recordDelivery: (motherId, req) => post("POST /mothers/:id/delivery", `/mothers/${e(motherId)}/delivery`, req),
    timeline: (motherId) => call("GET /mothers/:id/timeline", `/mothers/${e(motherId)}/timeline`),
    familyDemoAccounts: () => call("GET /family/demo-accounts", "/family/demo-accounts"),
    lookupMother: (identifier) => post("POST /mothers/lookup", "/mothers/lookup", { identifier }),
    requestAccess: (id, req) => post("POST /mothers/:id/access/request", `/mothers/${e(id)}/access/request`, req),
    grantAccess: (id, req) => post("POST /mothers/:id/access/grant", `/mothers/${e(id)}/access/grant`, req),
    emergencyAccess: (id, req) => post("POST /mothers/:id/access/emergency", `/mothers/${e(id)}/access/emergency`, req),
    sharedRecord: (id) => call("GET /mothers/:id/shared", `/mothers/${e(id)}/shared`),
    listAccess: () => call("GET /records-access", "/records-access"),
    familyAccess: () => call("GET /family/access", "/family/access"),
    familyRevokeAccess: (id) => post("POST /family/access/:id/revoke", `/family/access/${e(id)}/revoke`),
    familyRequestCode: (req) => post("POST /family/request-code", "/family/request-code", req),
    familyVerify: async (req) => {
      const r = await post<Awaited<ReturnType<WireApi["familyVerify"]>>>("POST /family/verify", "/family/verify", req);
      accessToken.set(r.accessToken);
      return r;
    },
    familyMe: () => call("GET /family/me", "/family/me"),
    familySetSharing: (req) => call("PUT /family/sharing", "/family/sharing", req),
    familyReport: (req) => post("POST /family/reports", "/family/reports", req),
    familyHelp: (req) => post("POST /family/help", "/family/help", req),
  };
}

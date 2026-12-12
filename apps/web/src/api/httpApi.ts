import { ROUTES, assertContract, type RouteKey } from "@mama-care/shared";
import type { WireApi } from "./wire";

/** Thrown for any non-2xx answer. `code` and `message` come from the server's error body. */
export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

/**
 * The real backend: `WireApi` over fetch. The access token is held in memory only and sent as
 * `Authorization: Bearer`. In dev builds every response is checked against the shared contract,
 * so a backend that drifts from it fails loudly here instead of corrupting the screens.
 */
export function httpWireApi(baseUrl: string): WireApi {
  const base = baseUrl.replace(/\/+$/, "");
  let token: string | null = null;

  async function call<T>(route: RouteKey, path: string, body?: unknown): Promise<T> {
    const method = route.split(" ")[0]!;
    const res = await fetch(`${base}${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data: unknown = undefined;
    try { data = text ? JSON.parse(text) : undefined; } catch { /* non-JSON error page */ }
    if (!res.ok) {
      const e = (data ?? {}) as { message?: string | string[]; code?: string; error?: string };
      const msg = Array.isArray(e.message) ? e.message.join(", ") : e.message ?? e.error ?? `Request failed (${res.status})`;
      throw new ApiError(res.status, msg, e.code);
    }
    if (import.meta.env.DEV && route in ROUTES) assertContract(route, "response", data);
    return data as T;
  }

  const e = encodeURIComponent;
  const post = <T>(route: RouteKey, path: string, body: unknown = {}) => call<T>(route, path, body);

  return {
    login: async (req) => {
      const r = await post<Awaited<ReturnType<WireApi["login"]>>>("POST /auth/login", "/auth/login", req);
      token = r.accessToken;
      return r;
    },
    me: () => call("GET /me", "/me"),
    logout: async () => {
      try { return await post<{ ok: true }>("POST /auth/logout", "/auth/logout"); } finally { token = null; }
    },
    listMothers: () => call("GET /mothers", "/mothers"),
    listReferrals: () => call("GET /referrals", "/referrals"),
    getReferral: (id) => call("GET /referrals/:id", `/referrals/${e(id)}`),
    createReferral: (req) => post("POST /referrals", "/referrals", req),
    acknowledge: (id) => post("POST /referrals/:id/acknowledge", `/referrals/${e(id)}/acknowledge`),
    arrive: (id) => post("POST /referrals/:id/arrive", `/referrals/${e(id)}/arrive`),
    close: (id, req) => post("POST /referrals/:id/close", `/referrals/${e(id)}/close`, req),
    saveVisit: (motherId, req) => post("POST /mothers/:id/visits", `/mothers/${e(motherId)}/visits`, req),
    listMessages: (motherId) => call("GET /mothers/:id/messages", `/mothers/${e(motherId)}/messages`),
    resetDemo: () => post("POST /admin/demo/reset", "/admin/demo/reset"),
    registerMother: (req) => post("POST /mothers", "/mothers", req),
    duplicateCheck: (req) => post("POST /mothers/duplicate-check", "/mothers/duplicate-check", req),
    adminDashboard: () => call("GET /admin/dashboard", "/admin/dashboard"),
    adminUsers: () => call("GET /admin/users", "/admin/users"),
    inviteUser: (req) => post("POST /admin/users", "/admin/users", req),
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
    familyRequestCode: (req) => post("POST /family/request-code", "/family/request-code", req),
    familyVerify: async (req) => {
      const r = await post<Awaited<ReturnType<WireApi["familyVerify"]>>>("POST /family/verify", "/family/verify", req);
      token = r.accessToken;
      return r;
    },
    familyMe: () => call("GET /family/me", "/family/me"),
    familySetSharing: (req) => call("PUT /family/sharing", "/family/sharing", req),
    familyReport: (req) => post("POST /family/reports", "/family/reports", req),
    familyHelp: (req) => post("POST /family/help", "/family/help", req),
  };
}

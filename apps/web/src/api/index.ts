import { mockApi } from "./mock";
import type { Api } from "./types";

/**
 * The PWA talks only to this `api` object. Today it is the in-memory mock. When the backend
 * implements the routes in docs/api-contract.md, add `httpApi.ts` (fetch + httpOnly cookie)
 * and switch here with VITE_API_MODE=http. Screens do not change.
 */
export const api: Api = mockApi;
export * from "./types";
export { facilities } from "./seed";

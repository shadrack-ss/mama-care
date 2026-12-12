import { mockWireApi } from "./mock";
import type { Api } from "./types";
import { adaptApi } from "./wire";

/**
 * The PWA talks only to this `api` object. Today it is the in-memory mock, which speaks the
 * exact wire format in packages/shared/src/contract.ts (and is tested against it). When the
 * backend implements those routes, add `httpApi.ts` implementing `WireApi` (fetch + httpOnly
 * cookie) and switch here with VITE_API_MODE=http. Screens do not change.
 */
export const api: Api = adaptApi(mockWireApi);
export * from "./types";
export { facilities } from "./seed";

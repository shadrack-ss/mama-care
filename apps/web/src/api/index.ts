import { httpWireApi } from "./httpApi";
import { mockWireApi } from "./mock";
import type { Api } from "./types";
import { adaptApi } from "./wire";

/**
 * The PWA talks only to this `api` object. With VITE_API_URL set (for example "/api") it uses the
 * real backend over HTTP; without it, the in-memory mock, which speaks the same wire format and is
 * tested against the same contract. Screens do not change.
 */
const API_URL = import.meta.env.VITE_API_URL as string | undefined;
export const api: Api = adaptApi(API_URL ? httpWireApi(API_URL) : mockWireApi);
export * from "./types";
export { accessToken, ApiError } from "./httpApi";
export { facilities } from "./seed";

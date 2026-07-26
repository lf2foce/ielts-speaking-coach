import { API_BASE } from "../config/env";
import { authHeaders, type AuthHeaders } from "../auth/auth-headers";
import { getAccessToken } from "../auth/auth-token";

export type { AuthHeaders };

/** Everything that reaches the API goes through here.
 *
 * Three things it adds over bare `fetch`, each because leaving it out produced a
 * screen that hangs rather than fails:
 *
 * - **A deadline on every call.** A request with no ceiling can wait forever on
 *   a phone that has drifted off Wi-Fi, and the user just sees a spinner. The
 *   long jobs (scoring, review, grading) pass their own, much larger, ceiling.
 * - **One retry on 401 with a fresh token.** Clerk's cached JWT can expire in
 *   the gap between assembling headers and the server reading them; re-minting
 *   and retrying once is Clerk's own recommended pattern.
 * - **The API's `detail` as the error message.** FastAPI puts the human-readable
 *   reason there; without this every failure reads "Request failed with 502".
 */
export interface RequestOptions {
  method?: string;
  /** JSON body. Mutually exclusive with `form`. */
  json?: unknown;
  /** Multipart body — for audio and essay uploads. */
  form?: FormData;
  /** Identity headers. Omit for the endpoints the API leaves open (uploading a
   * part, scoring, reviewing), matching the web client. */
  auth?: AuthHeaders;
  timeoutMs?: number;
  /** Human-readable fallback when the server says nothing useful. */
  errorPrefix?: string;
}

/** Carries the HTTP status so callers can distinguish "you're not a teacher"
 * (403) from "the server fell over" (5xx). */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
    this.name = "ApiError";
  }
}

const DEFAULT_TIMEOUT_MS = 20_000;

/** Scoring, practice review and writing all run two LLM passes server-side, so
 * they take tens of seconds. Same ceiling as the web client. */
export const LONG_JOB_TIMEOUT_MS = 5 * 60 * 1000;

function buildHeaders(options: RequestOptions, auth: AuthHeaders | undefined): Headers {
  const headers = new Headers();
  headers.set("Accept", "application/json");
  // Only for JSON. A multipart body must NOT get an explicit Content-Type —
  // fetch generates one with the boundary, and setting it by hand strips the
  // boundary and the server parses nothing.
  if (options.json !== undefined) headers.set("Content-Type", "application/json");
  for (const [key, value] of Object.entries(auth ?? {})) headers.set(key, value);
  return headers;
}

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const url = `${API_BASE}${path}`;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const body =
    options.json !== undefined ? JSON.stringify(options.json) : (options.form ?? undefined);

  const send = async (auth: AuthHeaders | undefined): Promise<Response> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, {
        method: options.method ?? (body ? "POST" : "GET"),
        headers: buildHeaders(options, auth),
        body: body as BodyInit | undefined,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  };

  let response: Response;
  try {
    response = await send(options.auth);

    // The cached token can expire between minting the headers and the server
    // reading them. Re-mint once with skipCache and try again before surfacing
    // an auth error to a user who is, in fact, signed in.
    if (response.status === 401 && options.auth?.Authorization) {
      const fresh = await getAccessToken(true);
      if (fresh) {
        response = await send({ ...options.auth, Authorization: `Bearer ${fresh}` });
      }
    }
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new ApiError(
        `${options.errorPrefix ?? "That"} is taking longer than expected. Check your connection.`,
        0
      );
    }
    throw new ApiError(`${options.errorPrefix ?? "We couldn't reach the service"}.`, 0);
  }

  if (!response.ok) {
    const detail = await readDetail(response);
    throw new ApiError(
      detail ?? `${options.errorPrefix ?? "The request failed"} (${response.status}).`,
      response.status
    );
  }

  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

/** FastAPI's error shape is `{"detail": "..."}`. Anything else (an HTML error
 * page from a proxy, an empty body) is ignored so the caller's own wording wins
 * rather than showing the user a stack trace. */
async function readDetail(response: Response): Promise<string | null> {
  try {
    const body = (await response.json()) as { detail?: unknown };
    return typeof body?.detail === "string" ? body.detail : null;
  } catch {
    return null;
  }
}

/** Convenience for the common "identify the caller, then call" pair. */
export async function authed<T>(path: string, options: RequestOptions = {}): Promise<T> {
  return request<T>(path, { ...options, auth: await authHeaders() });
}

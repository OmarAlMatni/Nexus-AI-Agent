export const API_URL = (process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8000").replace(/\/$/, "");
export const TOKEN_KEY = "nexus_token";
export const WORKSPACE_KEY = "nexus_workspace";

export class ApiError extends Error {
  status: number;
  code: string;
  details: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function getToken(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(TOKEN_KEY);
}

export function getWorkspaceId(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(WORKSPACE_KEY);
}

export function setSession(token: string | null, workspaceId?: string | null) {
  if (typeof window === "undefined") return;
  if (token) window.localStorage.setItem(TOKEN_KEY, token);
  else window.localStorage.removeItem(TOKEN_KEY);
  if (workspaceId !== undefined) {
    if (workspaceId) window.localStorage.setItem(WORKSPACE_KEY, workspaceId);
    else window.localStorage.removeItem(WORKSPACE_KEY);
  }
}

export function authHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  const token = getToken();
  const ws = getWorkspaceId();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (ws) headers["X-Workspace-Id"] = ws;
  return headers;
}

function parseError(status: number, body: unknown): ApiError {
  const err = (body as any)?.error;
  if (err && typeof err === "object") {
    return new ApiError(status, err.code || "error", err.message || "Request failed", err.details);
  }
  return new ApiError(status, "error", `Request failed with status ${status}`);
}

interface FetchOptions {
  method?: string;
  body?: unknown;
  signal?: AbortSignal;
  auth?: boolean;
}

export async function apiFetch<T>(path: string, options: FetchOptions = {}): Promise<T> {
  const { method = "GET", body, signal, auth = true } = options;
  const headers: Record<string, string> = { Accept: "application/json" };
  if (auth) Object.assign(headers, authHeaders());
  if (body !== undefined) headers["Content-Type"] = "application/json";
  let response: Response;
  try {
    response = await fetch(`${API_URL}/api${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
      cache: "no-store",
    });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new ApiError(0, "network_error", "Cannot reach the Nexus API. Check that the backend is running.");
  }
  if (response.status === 204) return undefined as T;
  let payload: any = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
    if (response.status === 401 && auth && typeof window !== "undefined") {
      setSession(null, null);
      if (!window.location.pathname.startsWith("/login") && !window.location.pathname.startsWith("/signup")) {
        window.location.href = "/login";
      }
    }
    throw parseError(response.status, payload);
  }
  return payload as T;
}

/** Streaming chat over the SSE endpoint. Calls onEvent for each parsed event. */
export async function streamChat(
  payload: { message: string; conversation_id?: string; project_id?: string },
  onEvent: (event: { type: string; [key: string]: any }) => void,
  signal?: AbortSignal
): Promise<void> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}/api/ai/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "text/event-stream", ...authHeaders() },
      body: JSON.stringify(payload),
      signal,
    });
  } catch (e) {
    if ((e as Error).name === "AbortError") return;
    throw new ApiError(0, "network_error", "Cannot reach the Nexus API. Check that the backend is running.");
  }
  if (!response.ok) {
    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    throw parseError(response.status, body);
  }
  if (!response.body) throw new ApiError(500, "stream_error", "Streaming is not supported by this browser.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let index;
    while ((index = buffer.indexOf("\n\n")) !== -1) {
      const raw = buffer.slice(0, index);
      buffer = buffer.slice(index + 2);
      for (const line of raw.split("\n")) {
        if (line.startsWith("data: ")) {
          try {
            onEvent(JSON.parse(line.slice(6)));
          } catch {
            /* ignore malformed chunk */
          }
        }
      }
    }
  }
}

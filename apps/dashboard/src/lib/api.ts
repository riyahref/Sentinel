const API_BASE_URL =
  typeof window !== "undefined"
    ? ""
    : process.env.NEXT_PUBLIC_API_URL || "http://localhost:3000";

let getAuthToken: () => string | null = () => null;
let getRefreshToken: () => string | null = () => null;
let onUnauthorizedCallback: (() => void) | null = null;

export function setAuthTokenGetter(fn: () => string | null) {
  getAuthToken = fn;
}

export function setRefreshTokenGetter(fn: () => string | null) {
  getRefreshToken = fn;
}

export function setOnUnauthorizedCallback(fn: () => void) {
  onUnauthorizedCallback = fn;
}

export interface User {
  id: string;
  email: string;
}

export interface LoginResponse {
  accessToken: string;
  refreshToken: string;
  user: User;
}

export interface Service {
  id: string;
  name: string;
  url: string;
  check_interval_seconds: number;
  expected_status_code: number;
  timeout_ms: number;
  status: "UP" | "DOWN" | "DEGRADED" | "UNKNOWN";
  lastCheckAt: string | null;
  /** Percent. Null when no check ran in that window. */
  uptime: {
    "24h": number | null;
    "7d": number | null;
    "30d": number | null;
  };
  /** Share of each window, from 0 to 1, that checks account for. */
  coverage: {
    "24h": number;
    "7d": number;
    "30d": number;
  };
  latency?: {
    p50: number;
    p95: number;
    p99: number;
  };
  apiKey?: string;
  created_at: string;
}

export function formatUptime(value: number | null | undefined): string {
  return value === null || value === undefined ? "No data" : `${value}%`;
}

export interface Check {
  id: string;
  service_id: string;
  checked_at: string;
  status_code: number | null;
  latency_ms: number | null;
  success: boolean;
  error_message: string | null;
}

export interface ErrorEvent {
  id: string;
  service_id: string;
  occurred_at: string;
  route: string | null;
  message: string;
  stack_trace: string | null;
}

export interface Incident {
  id: string;
  service_id: string;
  rule_id: string;
  opened_at: string;
  resolved_at: string | null;
  summary: string;
}

/** The API's message plus the first field it complained about. */
async function readError(res: Response, fallback: string): Promise<string> {
  const { error } = await res.json().catch(() => ({ error: undefined }));
  const [field] = Object.entries<string[]>(error?.details?.fieldErrors ?? {});
  return field ? `${field[0]}: ${field[1][0]}` : error?.message || fallback;
}

export async function loginApi(email: string, password: string): Promise<LoginResponse> {
  const res = await fetch(`${API_BASE_URL}/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData?.error?.message || "Login failed");
  }
  return res.json();
}

export async function refreshApi(refreshToken: string): Promise<{ accessToken: string }> {
  const res = await fetch(`${API_BASE_URL}/v1/auth/refresh`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refreshToken }),
  });
  if (!res.ok) {
    throw new Error("Failed to refresh token");
  }
  return res.json();
}

let isRefreshing = false;

async function authenticatedFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const token = getAuthToken();
  const headers = new Headers(init.headers || {});
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  let res = await fetch(url, { ...init, headers });

  if (res.status === 401) {
    const currentRefreshToken = getRefreshToken();
    if (currentRefreshToken && !isRefreshing) {
      isRefreshing = true;
      try {
        const refreshRes = await refreshApi(currentRefreshToken);
        isRefreshing = false;
        
        // Retry original request with new access token
        const retryHeaders = new Headers(init.headers || {});
        retryHeaders.set("Authorization", `Bearer ${refreshRes.accessToken}`);
        res = await fetch(url, { ...init, headers: retryHeaders });
      } catch (err) {
        isRefreshing = false;
        if (onUnauthorizedCallback) {
          onUnauthorizedCallback();
        }
      }
    } else if (onUnauthorizedCallback) {
      onUnauthorizedCallback();
    }
  }

  return res;
}

export async function fetchServices(): Promise<Service[]> {
  const res = await authenticatedFetch(`${API_BASE_URL}/v1/services`, { cache: "no-store" });
  if (!res.ok) throw new Error("Failed to fetch services");
  return res.json();
}

export async function fetchServiceDetails(id: string): Promise<Service> {
  const res = await authenticatedFetch(`${API_BASE_URL}/v1/services/${id}`, { cache: "no-store" });
  if (!res.ok) throw new Error("Failed to fetch service details");
  return res.json();
}

export async function fetchServiceChecks(id: string, range: string = "24h"): Promise<Check[]> {
  const res = await authenticatedFetch(`${API_BASE_URL}/v1/services/${id}/checks?range=${range}`, { cache: "no-store" });
  if (!res.ok) throw new Error("Failed to fetch service checks");
  return res.json();
}

export async function fetchServiceErrors(id: string, range: string = "24h"): Promise<ErrorEvent[]> {
  const res = await authenticatedFetch(`${API_BASE_URL}/v1/services/${id}/errors?range=${range}`, { cache: "no-store" });
  if (!res.ok) throw new Error("Failed to fetch service errors");
  return res.json();
}

export async function fetchServiceIncidents(id: string): Promise<Incident[]> {
  const res = await authenticatedFetch(`${API_BASE_URL}/v1/services/${id}/incidents`, { cache: "no-store" });
  if (!res.ok) throw new Error("Failed to fetch service incidents");
  return res.json();
}

export async function createService(data: {
  name: string;
  url: string;
  checkIntervalSeconds: number;
  expectedStatusCode: number;
  timeoutMs?: number;
}): Promise<Service> {
  const res = await authenticatedFetch(`${API_BASE_URL}/v1/services`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!res.ok) throw new Error(await readError(res, "Failed to create service"));
  return res.json();
}

import { SessionUser, authenticatedFetch } from "./session";

export interface LoginResponse {
  accessToken: string;
  user: SessionUser;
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
  const res = await fetch("/v1/auth/login", {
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

/** Ends the session on the server, which also clears the cookie. */
export async function logoutApi(): Promise<void> {
  const res = await fetch("/v1/auth/logout", { method: "POST" });
  if (!res.ok) throw new Error("Failed to sign out");
}

export async function fetchCurrentUser(): Promise<SessionUser> {
  const res = await authenticatedFetch("/v1/auth/me", { cache: "no-store" });
  if (!res.ok) throw new Error("Failed to fetch the current user");
  return (await res.json()).user;
}

export async function fetchServices(): Promise<Service[]> {
  const res = await authenticatedFetch("/v1/services", { cache: "no-store" });
  if (!res.ok) throw new Error("Failed to fetch services");
  return res.json();
}

export async function fetchServiceDetails(id: string): Promise<Service> {
  const res = await authenticatedFetch(`/v1/services/${id}`, { cache: "no-store" });
  if (!res.ok) throw new Error("Failed to fetch service details");
  return res.json();
}

export async function fetchServiceChecks(id: string, range: string = "24h"): Promise<Check[]> {
  const res = await authenticatedFetch(`/v1/services/${id}/checks?range=${range}`, { cache: "no-store" });
  if (!res.ok) throw new Error("Failed to fetch service checks");
  return res.json();
}

export async function fetchServiceErrors(id: string, range: string = "24h"): Promise<ErrorEvent[]> {
  const res = await authenticatedFetch(`/v1/services/${id}/errors?range=${range}`, { cache: "no-store" });
  if (!res.ok) throw new Error("Failed to fetch service errors");
  return res.json();
}

export async function fetchServiceIncidents(id: string): Promise<Incident[]> {
  const res = await authenticatedFetch(`/v1/services/${id}/incidents`, { cache: "no-store" });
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
  const res = await authenticatedFetch("/v1/services", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!res.ok) throw new Error(await readError(res, "Failed to create service"));
  return res.json();
}

export interface ServiceSettings {
  name: string;
  url: string;
  checkIntervalSeconds: number;
  expectedStatusCode: number;
  timeoutMs: number;
}

export async function updateService(id: string, change: Partial<ServiceSettings>): Promise<void> {
  const res = await authenticatedFetch(`/v1/services/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(change),
  });
  if (!res.ok) throw new Error(await readError(res, "Failed to save the service"));
}

export async function deleteService(id: string): Promise<void> {
  const res = await authenticatedFetch(`/v1/services/${id}`, { method: "DELETE" });
  // 404 means somebody else deleted it a moment ago.
  if (!res.ok && res.status !== 404) throw new Error(await readError(res, "Failed to delete the service"));
}

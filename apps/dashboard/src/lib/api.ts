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
  ai_enabled: boolean;
  status: "UP" | "DOWN" | "DEGRADED" | "UNKNOWN";
  lastCheckAt: string | null;
  latestCheck?: { latency_ms: number; success: boolean; error_message: string | null } | null;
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

export interface Check {
  id: string;
  service_id: string;
  checked_at: string;
  status_code: number | null;
  latency_ms: number | null;
  success: boolean;
  error_message: string | null;
}

export interface Incident {
  id: string;
  service_id: string;
  rule_id: string;
  opened_at: string;
  resolved_at: string | null;
  summary: string;
}

/** As listed under /v1/incidents. */
export interface IncidentOverview extends Incident {
  service_name: string;
  resolution: "recovered" | "rule_disabled" | "rule_archived" | null;
  acknowledged_at: string | null;
}

export interface IncidentDetail extends IncidentOverview {
  /** The rule when the incident opened. Null for older incidents. */
  rule: { type: AlertRuleType; config: Record<string, number>; recoveryCount: number } | null;
  /** What a person found out. */
  confirmed_category: CauseCategory | null;
  confirmed_cause: string | null;
  confirmed_at: string | null;
  events: Array<{
    at: string;
    type: string;
    actor_type: "user" | "system" | "ai";
    actor_email: string | null;
    detail: Record<string, unknown>;
  }>;
  deliveries: Array<{
    channel: string;
    event: string;
    status: "pending" | "sent" | "failed";
    attempts: number;
    last_error: string | null;
    sent_at: string | null;
  }>;
}

export const CAUSES = {
  bad_deploy: "A deploy",
  dependency_outage: "An outage of a dependency",
  database: "The database",
  resource_exhaustion: "A resource that ran out",
  config_or_credentials: "A setting or credentials",
  network_or_dns: "Network, DNS or a certificate",
  application_bug: "A bug in the application",
  insufficient_evidence: "Not enough evidence",
};
export type CauseCategory = keyof typeof CAUSES;

/** Its texts come from a model, from errors and from other people: show them as text only. */
export interface Report {
  category: CauseCategory;
  categoryEvidence: string[];
  summary: string;
  confidence: "low" | "medium" | "high";
  claims: Array<{ text: string; evidence: string[] }>;
  alternatives: Array<{ category: CauseCategory; whyLessLikely: string }>;
  nextSteps: Array<{ text: string; runbookEvidence: string | null }>;
  missingEvidence: string[];
}

export type Verdict = "correct" | "partly" | "wrong";

export interface Investigation {
  id: string;
  incident_id: string;
  status: "queued" | "running" | "completed" | "fallback" | "failed" | "skipped";
  status_reason: string | null;
  model: string | null;
  requests: number;
  input_tokens: number;
  output_tokens: number;
  feedback: Verdict | null;
  created_at: string;
}

export interface InvestigationDetail extends Investigation {
  /** From fixed rules. Every incident gets one. */
  heuristic_report: Report | null;
  /** From the model. */
  report: Report | null;
  evidence: Record<string, { kind: string; text: string }>;
  /** Only for admins. */
  steps?: Array<{ attempt: number; seq: number; tool: string; input: unknown; output: string | null; is_error: boolean }>;
}

export type AlertRuleType = "consecutive_failures" | "latency_p95_threshold" | "error_rate_threshold";

export interface AlertRule {
  id: string;
  type: AlertRuleType;
  config: Record<string, number>;
  enabled: boolean;
  recovery_count: number;
}

export interface AlertRuleSettings {
  type: AlertRuleType;
  config: Record<string, number>;
  enabled: boolean;
  recoveryCount: number;
}

export type ApiKeyScope = "errors:write" | "deploys:write";

export interface ApiKey {
  id: string;
  name: string;
  scopes: string[];
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

export type IssueStatus = "open" | "resolved" | "ignored";

/** Errors with the same cause. Title and culprit come from outside: show them as text only. */
export interface Issue {
  id: string;
  service_id: string;
  title: string;
  culprit: string | null;
  status: IssueStatus;
  event_count: number;
  first_seen_at: string;
  last_seen_at: string;
  resolved_at: string | null;
  isNew: boolean;
  isRegressed: boolean;
  priority: number;
}

export interface IssueDetail extends Issue {
  service_name: string;
  releases: Array<{ release: string; events: number; first_seen_at: string; last_seen_at: string }>;
}

export interface IssueEvent {
  id: string;
  occurred_at: string;
  route: string | null;
  message: string;
  stack_trace: string | null;
  release: string | null;
  error_type: string | null;
}

/** What people see in the forms, for the names that the API uses. */
const FIELD_NAMES: Record<string, string> = {
  checkIntervalSeconds: "Check interval", expectedStatusCode: "Expected status", timeoutMs: "Timeout", url: "URL", name: "Name",
  currentPassword: "Current password", newPassword: "New password", password: "Password", email: "Email", role: "Role",
  title: "Title", bodyMd: "Text", serviceIds: "Services", dependsOn: "Services", cause: "What happened",
};

/** The API's message about the first field it complained about, or its general one. */
async function readError(res: Response, fallback: string): Promise<string> {
  const { error } = await res.json().catch(() => ({ error: undefined }));
  const [field] = Object.entries<string[]>(error?.details?.fieldErrors ?? {});
  if (!field) return error?.message || fallback;
  const [key, [problem]] = field;
  const label = FIELD_NAMES[key] ?? key;
  return problem.startsWith(`${key} `) ? label + problem.slice(key.length) : `${label}: ${problem}`;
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
  if (!res.ok) throw new Error(await readError(res, "The services couldn't be loaded"));
  return res.json();
}

/** Numbers of checks per day in UTC, oldest first. The last one is today. A total of 0 means that no check ran. */
export interface DailyCounts {
  total: number[];
  ok: number[];
}

export interface DailyHistory {
  /** The first day, such as "2026-11-27". */
  from: string;
  days: number;
  services: Array<DailyCounts & { id: string }>;
}

export async function fetchDailyHistory(): Promise<DailyHistory> {
  const res = await authenticatedFetch("/v1/services/daily", { cache: "no-store" });
  if (!res.ok) throw new Error("Failed to load the daily history");
  return res.json();
}

export async function fetchServiceDetails(id: string): Promise<Service> {
  const res = await authenticatedFetch(`/v1/services/${id}`, { cache: "no-store" });
  if (!res.ok) throw new Error(await readError(res, "The service couldn't be loaded"));
  return res.json();
}

export interface ServiceMetrics {
  range: "24h" | "7d" | "30d";
  uptime: number | null;
  coverage: number;
  /** Null without checks. Estimates come from histograms: right about the range of a value, not about each millisecond. */
  latency: { p50: number | null; p95: number | null; p99: number | null; estimated: boolean };
  /** One point per step. `p95` is null when no check ran. */
  series: { t: string; total: number; ok: number; p95: number | null }[];
}

export async function fetchServiceMetrics(id: string, range: ServiceMetrics["range"]): Promise<ServiceMetrics> {
  const res = await authenticatedFetch(`/v1/services/${id}/metrics?range=${range}`, { cache: "no-store" });
  if (!res.ok) throw new Error(await readError(res, "The response times couldn't be loaded"));
  return res.json();
}

export async function fetchServiceChecks(id: string, range: string = "24h"): Promise<Check[]> {
  const res = await authenticatedFetch(`/v1/services/${id}/checks?range=${range}`, { cache: "no-store" });
  if (!res.ok) throw new Error(await readError(res, "The checks couldn't be loaded"));
  return res.json();
}

export async function fetchServiceIncidents(id: string): Promise<Incident[]> {
  const res = await authenticatedFetch(`/v1/services/${id}/incidents`, { cache: "no-store" });
  if (!res.ok) throw new Error(await readError(res, "The incidents couldn't be loaded"));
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
  aiEnabled: boolean;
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

const get = (path: string) => authenticatedFetch(path, { cache: "no-store" });

const send = (method: string, path: string, body?: object) =>
  authenticatedFetch(path, {
    method,
    ...(body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });

export async function fetchIncidents({
  status,
  before,
}: {
  status?: "open" | "resolved";
  before?: string;
}): Promise<{ incidents: IncidentOverview[]; nextCursor: string | null }> {
  const query = new URLSearchParams({ ...(status && { status }), ...(before && { before }) });
  const res = await get(`/v1/incidents?${query}`);
  if (!res.ok) throw new Error(await readError(res, "Failed to load the incidents"));
  return { incidents: await res.json(), nextCursor: res.headers.get("X-Next-Cursor") };
}

export async function fetchIncident(id: string): Promise<IncidentDetail> {
  const res = await get(`/v1/incidents/${id}`);
  if (!res.ok) throw new Error(await readError(res, "Failed to load the incident"));
  return res.json();
}

export async function acknowledgeIncident(id: string): Promise<IncidentDetail> {
  const res = await send("POST", `/v1/incidents/${id}/acknowledge`);
  if (!res.ok) throw new Error(await readError(res, "Failed to acknowledge the incident"));
  return res.json();
}

export async function fetchAlertRules(serviceId: string): Promise<AlertRule[]> {
  const res = await get(`/v1/services/${serviceId}/alert-rules`);
  if (!res.ok) throw new Error(await readError(res, "Failed to load the alert rules"));
  return res.json();
}

export async function createAlertRule(serviceId: string, rule: AlertRuleSettings): Promise<void> {
  const res = await send("POST", `/v1/services/${serviceId}/alert-rules`, rule);
  if (!res.ok) throw new Error(await readError(res, "Failed to save the alert rule"));
}

export async function updateAlertRule(id: string, change: Partial<AlertRuleSettings>): Promise<void> {
  const res = await send("PATCH", `/v1/alert-rules/${id}`, change);
  if (!res.ok) throw new Error(await readError(res, "Failed to save the alert rule"));
}

export async function deleteAlertRule(id: string): Promise<void> {
  const res = await send("DELETE", `/v1/alert-rules/${id}`);
  if (!res.ok && res.status !== 404) throw new Error(await readError(res, "Failed to delete the alert rule"));
}

export async function fetchApiKeys(serviceId: string): Promise<ApiKey[]> {
  const res = await get(`/v1/services/${serviceId}/api-keys`);
  if (!res.ok) throw new Error(await readError(res, "Failed to load the API keys"));
  return res.json();
}

/** The only time the key itself is available. */
export async function createApiKey(serviceId: string, name: string, scopes: ApiKeyScope[]): Promise<string> {
  const res = await send("POST", `/v1/services/${serviceId}/api-keys`, { name, scopes });
  if (!res.ok) throw new Error(await readError(res, "Failed to create the API key"));
  return (await res.json()).key;
}

export async function revokeApiKey(id: string): Promise<void> {
  const res = await send("DELETE", `/v1/api-keys/${id}`);
  if (!res.ok && res.status !== 404) throw new Error(await readError(res, "Failed to revoke the API key"));
}

export async function fetchIssues(
  serviceId: string,
  { status, sort, before }: { status?: IssueStatus; sort: "recent" | "priority"; before?: string }
): Promise<{ issues: Issue[]; nextCursor: string | null }> {
  const query = new URLSearchParams({ sort, ...(status && { status }), ...(before && { before }) });
  const res = await get(`/v1/services/${serviceId}/issues?${query}`);
  if (!res.ok) throw new Error(await readError(res, "Failed to load the issues"));
  return { issues: await res.json(), nextCursor: res.headers.get("X-Next-Cursor") };
}

export async function fetchIssue(id: string): Promise<IssueDetail> {
  const res = await get(`/v1/issues/${id}`);
  if (!res.ok) throw new Error(await readError(res, "Failed to load the issue"));
  return res.json();
}

export async function fetchIssueEvents(id: string, before?: string): Promise<{ events: IssueEvent[]; nextCursor: string | null }> {
  const res = await get(`/v1/issues/${id}/events${before ? `?${new URLSearchParams({ before })}` : ""}`);
  if (!res.ok) throw new Error(await readError(res, "Failed to load the errors"));
  return { events: await res.json(), nextCursor: res.headers.get("X-Next-Cursor") };
}

export async function setIssueStatus(id: string, status: IssueStatus): Promise<IssueDetail> {
  const res = await send("PATCH", `/v1/issues/${id}`, { status });
  if (!res.ok) throw new Error(await readError(res, "Failed to change the issue"));
  return res.json();
}

/** The newest one with its reports, or null when there is none. */
export async function fetchLatestInvestigation(incidentId: string): Promise<InvestigationDetail | null> {
  const list = await get(`/v1/incidents/${incidentId}/investigations?limit=1`);
  if (!list.ok) throw new Error(await readError(list, "Failed to load the analysis"));
  const [latest]: Investigation[] = await list.json();
  if (!latest) return null;
  const res = await get(`/v1/investigations/${latest.id}`);
  if (!res.ok) throw new Error(await readError(res, "Failed to load the analysis"));
  return res.json();
}

export async function startInvestigation(incidentId: string): Promise<void> {
  const res = await send("POST", `/v1/incidents/${incidentId}/investigations`);
  if (!res.ok) throw new Error(await readError(res, "Failed to start the investigation"));
}

export async function judgeInvestigation(id: string, verdict: Verdict): Promise<void> {
  const res = await send("PUT", `/v1/investigations/${id}/feedback`, { verdict });
  if (!res.ok) throw new Error(await readError(res, "Failed to save your answer"));
}

export async function confirmCause(incidentId: string, category: CauseCategory, cause: string): Promise<IncidentDetail> {
  const res = await send("PUT", `/v1/incidents/${incidentId}/confirmed-cause`, { category, cause });
  if (!res.ok) throw new Error(await readError(res, "Failed to save the cause"));
  return res.json();
}

/** Reported by a deploy script. Version and summary come from outside: show them as text only. */
export interface Deploy {
  id: string;
  version: string;
  commit_sha: string | null;
  summary: string | null;
  deployed_at: string;
}

export async function fetchDeploys(serviceId: string, before?: string): Promise<{ deploys: Deploy[]; nextCursor: string | null }> {
  const res = await get(`/v1/services/${serviceId}/deploys${before ? `?${new URLSearchParams({ before })}` : ""}`);
  if (!res.ok) throw new Error(await readError(res, "The deploys couldn't be loaded"));
  return { deploys: await res.json(), nextCursor: res.headers.get("X-Next-Cursor") };
}

export type Dependency = Pick<Service, "id" | "name">;

export async function fetchDependencies(serviceId: string): Promise<Dependency[]> {
  const res = await get(`/v1/services/${serviceId}/dependencies`);
  if (!res.ok) throw new Error(await readError(res, "The dependencies couldn't be loaded"));
  return (await res.json()).dependsOn;
}

/** Replaces the whole list. */
export async function setDependencies(serviceId: string, dependsOn: string[]): Promise<Dependency[]> {
  const res = await send("PUT", `/v1/services/${serviceId}/dependencies`, { dependsOn });
  if (!res.ok) throw new Error(await readError(res, "The dependencies couldn't be saved"));
  return (await res.json()).dependsOn;
}

export interface RunbookOverview {
  id: string;
  title: string;
  rule_types: AlertRuleType[];
  service_ids: string[];
  version: number;
  updated_at: string;
}

export interface Runbook extends RunbookOverview {
  body_md: string;
}

export interface RunbookText {
  title: string;
  bodyMd: string;
  ruleTypes: AlertRuleType[];
  serviceIds: string[];
}

/** With search words the best matches come first, and there are no pages. */
export async function fetchRunbooks({ q, before }: { q?: string; before?: string }): Promise<{ runbooks: RunbookOverview[]; nextCursor: string | null }> {
  const res = await get(`/v1/runbooks?${new URLSearchParams({ ...(q && { q }), ...(before && { before }) })}`);
  if (!res.ok) throw new Error(await readError(res, "The runbooks couldn't be loaded"));
  return { runbooks: await res.json(), nextCursor: res.headers.get("X-Next-Cursor") };
}

export async function fetchRunbook(id: string): Promise<Runbook> {
  const res = await get(`/v1/runbooks/${id}`);
  if (!res.ok) throw new Error(await readError(res, "The runbook couldn't be loaded"));
  return res.json();
}

/** `existing` is the version that was edited. The API refuses when somebody else saved a newer one. */
export async function saveRunbook(text: RunbookText, existing?: Pick<Runbook, "id" | "version">): Promise<Runbook> {
  const res = existing ? await send("PUT", `/v1/runbooks/${existing.id}`, { ...text, version: existing.version }) : await send("POST", "/v1/runbooks", text);
  if (!res.ok) throw new Error(await readError(res, "The runbook couldn't be saved"));
  return res.json();
}

export async function deleteRunbook(id: string): Promise<void> {
  const res = await send("DELETE", `/v1/runbooks/${id}`);
  if (!res.ok && res.status !== 404) throw new Error(await readError(res, "The runbook couldn't be deleted"));
}

export interface Account {
  id: string;
  email: string;
  role: SessionUser["role"];
  disabled_at: string | null;
  created_at: string;
}

export async function fetchAccounts(): Promise<Account[]> {
  const res = await get("/v1/users");
  if (!res.ok) throw new Error(await readError(res, "The people couldn't be loaded"));
  return res.json();
}

export async function createAccount(account: { email: string; password: string; role: Account["role"] }): Promise<Account> {
  const res = await send("POST", "/v1/users", account);
  if (!res.ok) throw new Error(await readError(res, "The account couldn't be added"));
  return res.json();
}

export async function updateAccount(id: string, change: { role?: Account["role"]; disabled?: boolean }): Promise<Account> {
  const res = await send("PATCH", `/v1/users/${id}`, change);
  if (!res.ok) throw new Error(await readError(res, "The account couldn't be changed"));
  return res.json();
}

/** Signs out every other session of this account. */
export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  const res = await send("POST", "/v1/auth/password", { currentPassword, newPassword });
  if (!res.ok) throw new Error(await readError(res, "The password couldn't be changed"));
}

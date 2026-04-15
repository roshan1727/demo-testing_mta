// ── API Base (all requests proxy through Vite → localhost:8082) ───────────────
// In dev:  /api  →  http://localhost:8082  (Vite proxy strips /api prefix)
// In prod: set VITE_API_BASE to the deployed backend URL
const _BASE = import.meta.env.VITE_API_BASE ?? "/api";

// Secondary base for PIPO / upload / migration routes.
// In dev: falls back to _BASE (/api) so all calls go through the same Vite proxy.
// In prod: VITE_API_PRIMARY is set to the deployed backend URL via .env.production.
export const API_PRIMARY =
  import.meta.env.VITE_API_PRIMARY ?? _BASE;

// ── Generic fetch helpers ─────────────────────────────────────────────────────
async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(text || `HTTP ${response.status}`);
  }
  return response.json() as Promise<T>;
}

async function postForm<T>(url: string, formData: FormData): Promise<T> {
  const response = await fetch(url, { method: "POST", body: formData });
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(text || `HTTP ${response.status}`);
  }
  return response.json() as Promise<T>;
}

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function pickFirstString(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) {
      return value;
    }
  }
  return "";
}

function toFiniteNumber(value: unknown): number | undefined {
  const parsed = typeof value === "number"
    ? value
    : typeof value === "string"
      ? Number(value)
      : Number.NaN;
  return Number.isFinite(parsed) ? parsed : undefined;
}

export interface QueueStatsResponse {
  queues: Record<string, Record<string, unknown>>;
  warning?: string;
}

function normalizeQueueStats(payload: unknown): QueueStatsResponse {
  if (!isRecord(payload)) {
    return { queues: {} };
  }

  const warning = typeof payload.warning === "string" ? payload.warning : undefined;
  const queueSource = isRecord(payload.queues) ? payload.queues : payload;
  const queues = Object.fromEntries(
    Object.entries(queueSource)
      .filter(([name, value]) => name !== "warning" && isRecord(value))
      .map(([name, value]) => [name, value as Record<string, unknown>])
  );

  return { queues, warning };
}

export interface PipelineTraceIncident {
  incident_id: string;
  message_guid: string;
  iflow_name: string;
  error_type: string;
  status: string;
  created_at: string;
  updated_at: string;
  root_cause?: string;
  proposed_fix?: string;
  pipeline_stage?: string;
  occurrence_count?: number;
  rca_confidence?: number;
}

export interface PipelineTraceResponse {
  incidents: PipelineTraceIncident[];
  total: number;
}

function normalizePipelineTraceIncident(payload: unknown, index: number): PipelineTraceIncident {
  const incident = isRecord(payload) ? payload : {};
  const createdAt = pickFirstString(
    incident.created_at,
    incident.createdAt,
    incident.first_seen,
    incident.last_seen
  );
  const updatedAt = pickFirstString(
    incident.updated_at,
    incident.last_seen,
    incident.updatedAt,
    incident.resolved_at,
    createdAt
  );

  return {
    incident_id: pickFirstString(incident.incident_id, incident.id) || `incident-${index + 1}`,
    message_guid: pickFirstString(
      incident.message_guid,
      incident.message_id,
      incident.correlation_id,
      incident.incident_id
    ),
    iflow_name: pickFirstString(
      incident.iflow_name,
      incident.iflow_id,
      incident.iflow,
      incident.artifact_id
    ) || "Unknown iFlow",
    error_type: pickFirstString(incident.error_type, incident.message_type) || "UNKNOWN",
    status: pickFirstString(incident.status, incident.final_status) || "UNKNOWN",
    created_at: createdAt || updatedAt,
    updated_at: updatedAt || createdAt,
    root_cause: pickFirstString(incident.root_cause, incident.diagnosis) || undefined,
    proposed_fix: pickFirstString(
      incident.proposed_fix,
      incident.fix_applied,
      incident.fix_summary,
      incident.recommendation
    ) || undefined,
    pipeline_stage: pickFirstString(incident.pipeline_stage) || undefined,
    occurrence_count: toFiniteNumber(incident.occurrence_count ?? incident.occurrences),
    rca_confidence: toFiniteNumber(incident.rca_confidence),
  };
}

function normalizePipelineTrace(payload: unknown): PipelineTraceResponse {
  const data = isRecord(payload) ? payload : {};
  const incidents = Array.isArray(data.incidents)
    ? data.incidents.map((incident, index) => normalizePipelineTraceIncident(incident, index))
    : [];

  return {
    incidents,
    total: toFiniteNumber(data.total) ?? incidents.length,
  };
}

// ── User ──────────────────────────────────────────────────────────────────────
export async function fetchCurrentUser(): Promise<unknown> {
  return request(`/user-api/currentUser`);
}

// ── History ───────────────────────────────────────────────────────────────────
export async function fetchAllHistory(email: string): Promise<{ history: unknown[] }> {
  return request(`${_BASE}/get_all_history?user_id=${encodeURIComponent(email)}`);
}

// ── Orchestrator / Chat ───────────────────────────────────────────────────────
export async function sendChatMessage(
  formData: FormData
): Promise<{ response: string; id: string }> {
  return postForm(`${_BASE}/query`, formData);
}

// ── Observability (Smart Monitoring) ─────────────────────────────────────────
export async function fetchMonitorMessages(): Promise<{ messages: unknown[] }> {
  return request(`${_BASE}/smart-monitoring/messages`);
}

export async function fetchMonitorMessageDetail(guid: string): Promise<unknown> {
  return request(`${_BASE}/smart-monitoring/messages/${guid}`);
}

export interface IApplyFixResponse {
  incident_id: string;
  message_guid: string;
  iflow_id?: string;
  status: string;
  message?: string;
  // sync=true fields
  success?: boolean;
  fix_applied?: boolean;
  deploy_success?: boolean;
  summary?: string;
  technical_details?: string;
  failed_stage?: string;
}

export async function applyMessageFix(guid: string): Promise<IApplyFixResponse> {
  return request(`${_BASE}/smart-monitoring/messages/${guid}/apply_fix`, {
    method: "POST",
    body: JSON.stringify({ user_id: "user" }),
  });
}

export interface IFixStatus {
  incident_id: string;
  status: string;
  fix_summary?: string;
  resolved_at?: string;
  verification_status?: string;
  root_cause?: string;
  proposed_fix?: string;
  rca_confidence?: number;
  iflow_id?: string;
}

export async function fetchFixStatus(incidentId: string): Promise<IFixStatus> {
  return request(`${_BASE}/smart-monitoring/incidents/${incidentId}/fix_status`);
}

// ── Test Suite ────────────────────────────────────────────────────────────────
export async function fetchTestSuiteLogs(): Promise<{ ts_logs: unknown[] }> {
  return request(`${_BASE}/get_testsuite_logs`);
}

// ── Migration Wizard ──────────────────────────────────────────────────────────
export async function uploadMigrationFiles(
  formData: FormData
): Promise<{ oldCode: string; newCode: string }> {
  return postForm(`${API_PRIMARY}/fix-error/new`, formData);
}

// ── PIPO Details ──────────────────────────────────────────────────────────────
export async function fetchPipoDetails(): Promise<unknown[]> {
  return request(`${API_PRIMARY}/getPIPODetails`);
}

// ── File Upload ───────────────────────────────────────────────────────────────
export async function uploadFile(formData: FormData): Promise<unknown> {
  return postForm(`${API_PRIMARY}/uploadFiles`, formData);
}

// ── Dashboard ─────────────────────────────────────────────────────────────────
export async function fetchDashboardKpi(): Promise<unknown> {
  return request(`${_BASE}/smart-monitoring/dashboard/kpi-cards`);
}

export async function fetchDashboardStatusBreakdown(): Promise<unknown[]> {
  const data = await request<unknown>(`${_BASE}/smart-monitoring/dashboard/status-breakdown`);
  if (Array.isArray(data)) return data;
  return (data as Record<string, unknown[]>).data
    || (data as Record<string, unknown[]>).results
    || [data];
}

export async function fetchDashboardErrorDistribution(): Promise<{ distribution: unknown[] }> {
  return request(`${_BASE}/smart-monitoring/dashboard/error-distribution`);
}

export async function fetchDashboardTopIflows(): Promise<{ top_iflows: unknown[] }> {
  return request(`${_BASE}/smart-monitoring/dashboard/top-failing-iflows`);
}

export async function fetchDashboardTimeline(): Promise<{ series: unknown[] }> {
  return request(`${_BASE}/smart-monitoring/dashboard/failures-over-time`);
}

export async function fetchDashboardRecentFailures(): Promise<{ recent_failures: unknown[] }> {
  return request(`${_BASE}/smart-monitoring/dashboard/recent-failures-table`);
}

export async function fetchDashboardActiveIncidents(): Promise<{ active_incidents: unknown[] }> {
  return request(`${_BASE}/smart-monitoring/dashboard/active-incidents-table`);
}

// ── Agent Pipeline ────────────────────────────────────────────────────────────
export interface AgentStatus {
  pipeline_running: boolean;
  started_at:       string | null;
  aem_connected:    boolean;
  agents:           Record<string, string>;
  message?:         string;
}

export interface AgentCatalogEntry {
  id: string;
  name: string;
  description: string;
  version: string;
  status: "online" | "busy" | "offline";
  skills: string[];
  emoji: string;
  gradient: string;
  accent: string;
}

export async function fetchPipelineStatus(): Promise<AgentStatus> {
  return request(`${_BASE}/agents/status`);
}

export async function fetchAgentCatalog(): Promise<{ agents: AgentCatalogEntry[]; updated_at: string }> {
  return request(`${_BASE}/agents/catalog`);
}

export async function startPipeline(): Promise<{ message: string; status: AgentStatus }> {
  return request(`${_BASE}/agents/start`, { method: "POST" });
}

export async function stopPipeline(): Promise<{ message: string }> {
  return request(`${_BASE}/agents/stop`, { method: "POST" });
}

export async function fetchQueueStats(): Promise<QueueStatsResponse> {
  const data = await request<unknown>(`${_BASE}/agents/queues/stats`);
  return normalizeQueueStats(data);
}

export async function searchKnowledge(
  errorMessage: string,
  errorType?: string,
  topK = 3
): Promise<{ query: string; results: unknown[]; count: number }> {
  const params = new URLSearchParams({ error_message: errorMessage, top_k: String(topK) });
  if (errorType) params.set("error_type", errorType);
  return request(`${_BASE}/agents/knowledge/search?${params}`);
}

export async function fetchPipelineTrace(
  limit = 20
): Promise<PipelineTraceResponse> {
  const data = await request<unknown>(`${_BASE}/agents/pipeline/trace?limit=${limit}`);
  return normalizePipelineTrace(data);
}

export async function fetchIncidents(
  status?: string,
  limit = 50
): Promise<{ incidents: unknown[]; total: number }> {
  const params = new URLSearchParams({ limit: String(limit) });
  if (status) params.set("status", status);
  return request(`${_BASE}/autonomous/incidents?${params}`);
}

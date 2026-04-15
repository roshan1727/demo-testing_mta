import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  fetchPipelineStatus,
  startPipeline,
  stopPipeline,
  fetchQueueStats,
  fetchPipelineTrace,
  searchKnowledge,
} from "../../services/api.ts";
import type { PipelineTraceIncident } from "../../services/api.ts";
import { downloadCsv, formatLocalDateTime, getDateValue } from "../../utils/data-tools.ts";
import { tooltipJoin, tooltipText } from "../../utils/tooltip-tools.ts";
import styles from "./pipeline.module.css";

// ── Agent metadata ────────────────────────────────────────────────────────────
const AGENT_META: Record<string, { emoji: string; label: string; desc: string; gradient: string; accent: string }> = {
  observer:     { emoji:"👁️",  label:"Observer Agent",     desc:"Subscribes to all AEM event topics; deduplicates and creates incidents",  gradient:"linear-gradient(135deg,#0f172a 0%,#1e40af 100%)", accent:"#60a5fa" },
  classifier:   { emoji:"🏷️",  label:"Classifier Agent",   desc:"Error topic filter — classifies error type, confidence and severity",     gradient:"linear-gradient(135deg,#1e1b4b 0%,#7c3aed 100%)", accent:"#a78bfa" },
  rca:          { emoji:"🧠",  label:"RCA Agent",           desc:"Causality queue — root cause analysis via SAP AI Core",                   gradient:"linear-gradient(135deg,#064e3b 0%,#059669 100%)", accent:"#34d399" },
  fixer:        { emoji:"🔧",  label:"Fixer Agent",         desc:"Remediation — patch generation and risk assessment (LOW/MEDIUM/HIGH)",    gradient:"linear-gradient(135deg,#312e81 0%,#6d28d9 100%)", accent:"#c084fc" },
  orchestrator: { emoji:"🎯",  label:"Orchestrator",        desc:"Policy routing — routes incidents by confidence threshold and error type", gradient:"linear-gradient(135deg,#134e4a 0%,#0f766e 100%)", accent:"#2dd4bf" },
};

const STAGE_ORDER = ["observer", "classifier", "rca", "fixer", "orchestrator"];

const REMEDIATED_STATUSES = new Set([
  "AUTO_FIXED",
  "FIX_APPLIED",
  "FIX_APPLIED_PENDING_VERIFICATION",
  "HUMAN_FIXED",
  "REMEDIATED",
]);

const MANUAL_REVIEW_STATUSES = new Set([
  "MANUAL_REVIEW",
  "PENDING_APPROVAL",
  "TICKET_CREATED",
]);

const FAILED_STATUSES = new Set(["FAILED", "FIX_FAILED"]);

function normalizeStatusKey(status: string | null | undefined): string {
  return String(status ?? "").trim().toUpperCase().replace(/\s+/g, "_");
}

function getLatestIncidentTime(incident: PipelineTraceIncident): number {
  return getDateValue(incident.updated_at)
    ?? getDateValue(incident.created_at)
    ?? 0;
}

function formatConfidence(confidence: number | undefined): string | null {
  if (typeof confidence !== "number" || !Number.isFinite(confidence)) {
    return null;
  }

  const percentage = confidence > 1 ? confidence : confidence * 100;
  return `${percentage.toFixed(0)}% confidence`;
}

// ── Types ─────────────────────────────────────────────────────────────────────
interface KnowledgeResult {
  fix_description: string;
  similarity_score: number;
  error_type: string;
  iflow_name?: string;
}

export default function Pipeline() {
  const [toggling, setToggling] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [traceSearch, setTraceSearch] = useState("");
  const [traceStatus, setTraceStatus] = useState("ALL");
  const [traceLimit, setTraceLimit] = useState(30);
  const [knowledgeQuery, setKnowledgeQuery] = useState("");
  const [knowledgeResults, setKnowledgeResults] = useState<KnowledgeResult[] | null>(null);
  const [knowledgeLoading, setKnowledgeLoading] = useState(false);
  const pipelineRefresh = autoRefresh ? 4_000 : false;
  const traceRefresh = autoRefresh ? 6_000 : false;
  const queueRefresh = autoRefresh ? 8_000 : false;

  // ── Queries ──────────────────────────────────────────────────────────────
  const {
    data: pipelineData,
    refetch: refetchPipelineStatus,
    dataUpdatedAt: pipelineUpdatedAt,
    isFetching: pipelineFetching,
  } = useQuery({
    queryKey: ["pipeline-status"],
    queryFn: fetchPipelineStatus,
    refetchInterval: pipelineRefresh,
    refetchIntervalInBackground: autoRefresh,
    refetchOnWindowFocus: "always",
  });

  const {
    data: queueStats,
    refetch: refetchQueueStats,
    dataUpdatedAt: queueUpdatedAt,
    isFetching: queueFetching,
  } = useQuery({
    queryKey: ["queue-stats"],
    queryFn: fetchQueueStats,
    refetchInterval: queueRefresh,
    refetchIntervalInBackground: autoRefresh,
    refetchOnWindowFocus: "always",
  });

  const {
    data: traceData,
    refetch: refetchTrace,
    dataUpdatedAt: traceUpdatedAt,
    isFetching: traceFetching,
  } = useQuery({
    queryKey: ["pipeline-trace", traceLimit],
    queryFn: () => fetchPipelineTrace(traceLimit),
    refetchInterval: traceRefresh,
    refetchIntervalInBackground: autoRefresh,
    refetchOnWindowFocus: "always",
  });

  async function handleRefreshAll() {
    await Promise.all([
      refetchPipelineStatus(),
      refetchTrace(),
      refetchQueueStats(),
    ]);
  }

  // ── Pipeline control ─────────────────────────────────────────────────────
  async function handleToggle() {
    setToggling(true);
    try {
      if (pipelineData?.pipeline_running) {
        await stopPipeline();
      } else {
        await startPipeline();
      }
      await handleRefreshAll();
    } finally {
      setToggling(false);
    }
  }

  // ── Knowledge search ─────────────────────────────────────────────────────
  async function handleKnowledgeSearch() {
    if (!knowledgeQuery.trim()) return;
    setKnowledgeLoading(true);
    try {
      const res = await searchKnowledge(knowledgeQuery.trim());
      setKnowledgeResults(res.results as KnowledgeResult[]);
    } catch {
      setKnowledgeResults([]);
    } finally {
      setKnowledgeLoading(false);
    }
  }

  const running = pipelineData?.pipeline_running ?? false;
  const agentStatuses: Record<string, string> = pipelineData?.agents ?? {};
  const queueEntries = Object.entries(queueStats?.queues ?? {});
  const queueWarning = queueStats?.warning;
  const incidents = useMemo(
    () => [...(traceData?.incidents ?? [])].sort((left, right) => getLatestIncidentTime(right) - getLatestIncidentTime(left)),
    [traceData?.incidents]
  );
  const traceStatuses = Array.from(new Set(incidents.map((incident) => incident.status).filter(Boolean))).sort((left, right) => left.localeCompare(right));
  const normalizedTraceSearch = traceSearch.trim().toLowerCase();
  const filteredIncidents = incidents.filter((incident) => {
    const matchesStatus = traceStatus === "ALL" || incident.status === traceStatus;
    if (!matchesStatus) return false;
    if (!normalizedTraceSearch) return true;
    return [
      incident.iflow_name,
      incident.error_type,
      incident.status,
      incident.root_cause,
      incident.proposed_fix,
      incident.message_guid,
      incident.incident_id,
      incident.pipeline_stage,
    ].some((value) => String(value ?? "").toLowerCase().includes(normalizedTraceSearch));
  });
  const traceSummary = incidents.reduce((summary, incident) => {
    const statusKey = normalizeStatusKey(incident.status);
    summary.total += 1;
    if (REMEDIATED_STATUSES.has(statusKey)) summary.remediated += 1;
    if (MANUAL_REVIEW_STATUSES.has(statusKey)) summary.manualReview += 1;
    if (FAILED_STATUSES.has(statusKey)) summary.failed += 1;
    return summary;
  }, {
    total: 0,
    remediated: 0,
    manualReview: 0,
    failed: 0,
  });
  const traceVisibleCount = filteredIncidents.length;
  const traceTotalCount = traceData?.total ?? incidents.length;
  const pipelineUpdatedLabel = Math.max(pipelineUpdatedAt, queueUpdatedAt, traceUpdatedAt) > 0
    ? formatLocalDateTime(new Date(Math.max(pipelineUpdatedAt, queueUpdatedAt, traceUpdatedAt)).toISOString())
    : "Waiting for pipeline data";
  const isRefreshing = pipelineFetching || queueFetching || traceFetching;
  const traceEmptyMessage = incidents.length === 0
    ? "No incidents yet. Start the pipeline to begin processing."
    : "No incidents match the current trace filters.";
  const queueEmptyMessage = queueFetching
    ? "Refreshing queue metrics…"
    : queueWarning
      ? "Queue metrics will appear here once AEM SEMP is configured."
      : "Queue metrics are not available yet.";

  function handleExportTrace() {
    downloadCsv("pipeline-trace.csv", filteredIncidents, [
      { header: "Incident ID", value: (row) => row.incident_id },
      { header: "Message GUID", value: (row) => row.message_guid },
      { header: "iFlow", value: (row) => row.iflow_name },
      { header: "Error Type", value: (row) => row.error_type },
      { header: "Status", value: (row) => row.status },
      { header: "Root Cause", value: (row) => row.root_cause },
      { header: "Proposed Fix", value: (row) => row.proposed_fix },
      { header: "Created At", value: (row) => row.created_at },
      { header: "Updated At", value: (row) => row.updated_at },
    ]);
  }

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div className={styles.page}>

      {/* ── Header ── */}
      <div className={styles.header}>
        <div>
          <h1 className={styles.pageTitle}>Auto-Remediation Pipeline</h1>
          <p className={styles.pageSubtitle}>
            5-agent AEM pipeline · SAP AI Core · Intelligent Event Routing
          </p>
        </div>
        <div className={styles.headerRight}>
          <span className={styles.updatedAt} title="Latest successful refresh time across pipeline status, queue metrics, and trace data.">Last refresh {pipelineUpdatedLabel}</span>
          <span className={`${styles.statusBadge} ${running ? styles.statusBadgeOn : styles.statusBadgeOff}`} title={running ? "The pipeline is currently processing incidents." : "The pipeline is stopped and not processing new work."}>
            {running ? "● Running" : "○ Stopped"}
          </span>
          {pipelineData?.aem_connected && (
            <span className={styles.aemBadge} title="Adobe Event Mesh connectivity is active for the remediation pipeline.">AEM Connected</span>
          )}
          <button
            className={`${styles.toggleBtn} ${running ? styles.toggleBtnStop : styles.toggleBtnStart}`}
            onClick={handleToggle}
            disabled={toggling}
            title={running ? "Stop the remediation pipeline and pause all automated agent activity." : "Start the remediation pipeline and begin processing new events."}
          >
            {toggling ? "…" : running ? "Stop Pipeline" : "Start Pipeline"}
          </button>
        </div>
      </div>

      <div className={styles.controlBar}>
        <input
          className={styles.filterInput}
          placeholder="Search trace by iFlow, error type, incident, GUID, or RCA"
          value={traceSearch}
          onChange={(event) => setTraceSearch(event.target.value)}
          title="Search the pipeline trace by iFlow, error type, incident ID, GUID, stage, or remediation details."
        />
        <select
          className={styles.filterSelect}
          value={traceStatus}
          onChange={(event) => setTraceStatus(event.target.value)}
          title="Filter the incident trace by pipeline status."
        >
          <option value="ALL">All statuses</option>
          {traceStatuses.map((status) => (
            <option key={status} value={status}>{status}</option>
          ))}
        </select>
        <select
          className={styles.filterSelect}
          value={String(traceLimit)}
          onChange={(event) => setTraceLimit(Number(event.target.value))}
          title="Choose how many of the latest pipeline incidents to request from the backend."
        >
          {[10, 30, 50, 100].map((value) => (
            <option key={value} value={value}>Latest {value}</option>
          ))}
        </select>
        <button
          className={`${styles.secondaryBtn} ${autoRefresh ? styles.secondaryBtnActive : ""}`}
          onClick={() => setAutoRefresh((value) => !value)}
          title={autoRefresh ? "Automatic refresh is enabled for pipeline status, queues, and incident trace." : "Enable automatic refresh for the pipeline page."}
        >
          {autoRefresh ? "Auto refresh on" : "Auto refresh off"}
        </button>
        <button className={styles.secondaryBtn} onClick={() => void handleRefreshAll()} disabled={isRefreshing} title="Refetch pipeline status, queue metrics, and incident trace immediately.">
          {isRefreshing ? "Refreshing..." : "Refresh all"}
        </button>
        <button className={styles.primaryBtn} onClick={handleExportTrace} disabled={filteredIncidents.length === 0} title="Download the currently visible pipeline trace rows as CSV.">
          Export trace
        </button>
      </div>

      <div className={styles.summaryGrid}>
        <div className={styles.summaryCard} title={tooltipText("Incidents in trace", "Total incidents returned in the current pipeline trace view.", traceSummary.total)}>
          <span className={styles.summaryValue}>{traceSummary.total}</span>
          <span className={styles.summaryLabel}>Incidents in trace</span>
        </div>
        <div className={styles.summaryCard} title={tooltipText("Remediated", "Incidents that reached a successful remediation state.", traceSummary.remediated)}>
          <span className={styles.summaryValue}>{traceSummary.remediated}</span>
          <span className={styles.summaryLabel}>Remediated</span>
        </div>
        <div className={styles.summaryCard} title={tooltipText("Manual review", "Incidents waiting on human approval or manual intervention.", traceSummary.manualReview)}>
          <span className={styles.summaryValue}>{traceSummary.manualReview}</span>
          <span className={styles.summaryLabel}>Manual review</span>
        </div>
        <div className={styles.summaryCard} title={tooltipText("Failed", "Incidents where automated remediation did not complete successfully.", traceSummary.failed)}>
          <span className={styles.summaryValue}>{traceSummary.failed}</span>
          <span className={styles.summaryLabel}>Failed</span>
        </div>
      </div>

      {/* ── Agent flow ── */}
      <div className={styles.sectionLabel}>Agent Flow</div>
      <div className={styles.agentFlow}>
        {STAGE_ORDER.map((key, i) => {
          const meta = AGENT_META[key];
          const rawStatus = agentStatuses[key] ?? "unknown";
          const isRunning = rawStatus === "running";
          return (
            <div key={key} className={styles.flowItem}>
              <div
                className={`${styles.agentCard} ${isRunning ? styles.agentCardActive : ""}`}
                style={{ borderColor: isRunning ? meta.accent : "transparent" }}
                title={tooltipJoin(meta.label, meta.desc, isRunning ? "Current state: running." : running ? "Current state: stopped." : "Current state: idle.")}
              >
                <div className={styles.agentBanner} style={{ borderLeft: `3px solid ${meta.accent}` }}>
                  <span className={styles.agentEmoji}>{meta.emoji}</span>
                  <span className={`${styles.agentDot} ${isRunning ? styles.dotRunning : styles.dotIdle}`} />
                </div>
                <div className={styles.agentInfo}>
                  <span className={styles.agentLabel}>{meta.label}</span>
                  <span className={styles.agentStatus} style={{ color: isRunning ? meta.accent : "#64748b" }}>
                    {isRunning ? "Running" : running ? "Stopped" : "Idle"}
                  </span>
                  <span className={styles.agentDesc}>{meta.desc}</span>
                </div>
              </div>
              {i < STAGE_ORDER.length - 1 && (
                <span className={`${styles.flowArrow} ${isRunning ? styles.flowArrowActive : ""}`}>→</span>
              )}
            </div>
          );
        })}
      </div>

      {/* ── Queue stats ── */}
      <div className={styles.sectionLabel}>Queue Stats</div>
      {queueWarning && <div className={styles.queueNotice}>{queueWarning}</div>}
      <div className={styles.queueGrid}>
        {queueEntries.length === 0 ? (
          <div className={styles.queueEmpty}>{queueEmptyMessage}</div>
        ) : (
          queueEntries.map(([qName, stats]) => (
            <div key={qName} className={styles.queueCard} title={tooltipJoin("Queue metrics.", qName, ...Object.entries(stats).map(([metric, value]) => `${metric}: ${String(value)}`))}>
              <span className={styles.queueName} title="Queue name reported by the backend metrics feed.">{qName}</span>
              <div className={styles.queueStats}>
                {Object.entries(stats).map(([k, v]) => (
                  <span key={k} className={styles.queueStat} title={tooltipJoin("Queue metric.", `${k}: ${String(v)}`)}>
                    <span className={styles.queueStatKey}>{k}</span>
                    <span className={styles.queueStatVal}>{String(v)}</span>
                  </span>
                ))}
              </div>
            </div>
          ))
        )}
      </div>

      {/* ── Knowledge search ── */}
      <div className={styles.sectionLabel}>Knowledge Base Search</div>
      <div className={styles.knowledgePanel}>
        <div className={styles.knowledgeInputRow}>
          <input
            className={styles.knowledgeInput}
            placeholder="Search for similar fixes… e.g. 'Connection refused to SOAP endpoint'"
            value={knowledgeQuery}
            onChange={e => setKnowledgeQuery(e.target.value)}
            onKeyDown={e => e.key === "Enter" && handleKnowledgeSearch()}
            title="Search the knowledge base for similar historical fixes using an error phrase or symptom."
          />
          <button
            className={styles.knowledgeBtn}
            onClick={handleKnowledgeSearch}
            disabled={knowledgeLoading || !knowledgeQuery.trim()}
            title="Run a semantic search across known remediation patterns."
          >
            {knowledgeLoading ? "Searching…" : "Search"}
          </button>
        </div>

        {knowledgeResults !== null && (
          <div className={styles.knowledgeResults}>
            {knowledgeResults.length === 0 ? (
              <div className={styles.knowledgeEmpty}>No similar fixes found.</div>
            ) : (
              knowledgeResults.map((r, i) => (
                <div key={i} className={styles.knowledgeResultCard} title={tooltipJoin("Knowledge match.", r.error_type, r.iflow_name, `Similarity ${(r.similarity_score * 100).toFixed(1)}%.`, r.fix_description)}>
                  <div className={styles.knowledgeResultHeader}>
                    <span className={styles.knowledgeResultType}>{r.error_type}</span>
                    <span className={styles.knowledgeResultScore}>
                      {(r.similarity_score * 100).toFixed(1)}% match
                    </span>
                  </div>
                  {r.iflow_name && (
                    <span className={styles.knowledgeResultIflow}>{r.iflow_name}</span>
                  )}
                  <p className={styles.knowledgeResultFix}>{r.fix_description}</p>
                </div>
              ))
            )}
          </div>
        )}
      </div>

      {/* ── Pipeline trace ── */}
      <div className={styles.sectionLabel}>
        Pipeline Trace
        <span className={styles.sectionCount} title="Visible incidents after filtering compared with the total incidents returned from the backend.">{traceVisibleCount} visible · {traceTotalCount} total</span>
      </div>
      <div className={styles.traceTable}>
        {filteredIncidents.length === 0 ? (
          <div className={styles.traceEmpty}>{traceEmptyMessage}</div>
        ) : (
          <table className={styles.table}>
            <thead>
              <tr>
                <th title="iFlow name, incident ID, and message GUID.">iFlow / Incident</th>
                <th title="Error classification for the incident.">Error Type</th>
                <th title="Current status and derived pipeline stage.">Status / Stage</th>
                <th title="Known root cause and suggested remediation.">Root Cause / Fix</th>
                <th title="Most recent update time and original creation time.">Latest Activity</th>
              </tr>
            </thead>
            <tbody>
              {filteredIncidents.map((inc) => (
                <tr key={inc.incident_id} title={tooltipJoin("Pipeline incident.", `Incident ${inc.incident_id}.`, `iFlow ${inc.iflow_name}.`, `Status ${inc.status}.`, inc.pipeline_stage ? `Stage ${inc.pipeline_stage}.` : "", inc.proposed_fix ? `Fix ${inc.proposed_fix}.` : "")}>
                  <td className={styles.tdIflow}>
                    <div className={styles.tracePrimary}>{inc.iflow_name}</div>
                    <div className={styles.traceMeta}>{inc.incident_id}</div>
                    {inc.message_guid && <div className={styles.traceMeta}>{inc.message_guid}</div>}
                  </td>
                  <td><span className={styles.errorTypeBadge}>{inc.error_type}</span></td>
                  <td>
                    <div className={styles.statusStack}>
                      <span className={`${styles.statusChip} ${styles[`chip-${normalizeStatusKey(inc.status).toLowerCase()}`] ?? ""}`} title="Current incident status in the remediation pipeline.">{inc.status}</span>
                      {inc.pipeline_stage && <span className={styles.traceMeta}>{inc.pipeline_stage}</span>}
                    </div>
                  </td>
                  <td className={styles.tdRca}>
                    <div className={styles.tracePrimaryText}>{inc.root_cause ?? "—"}</div>
                    {inc.proposed_fix && <div className={styles.traceMeta}>Fix: {inc.proposed_fix}</div>}
                    {(inc.occurrence_count != null || inc.rca_confidence != null) && (
                      <div className={styles.traceMeta}>
                        {inc.occurrence_count != null ? `${inc.occurrence_count} occurrences` : ""}
                        {inc.occurrence_count != null && inc.rca_confidence != null ? " · " : ""}
                        {formatConfidence(inc.rca_confidence) ?? ""}
                      </div>
                    )}
                  </td>
                  <td className={styles.tdDate}>
                    <div>{formatLocalDateTime(inc.updated_at || inc.created_at)}</div>
                    {inc.created_at && inc.created_at !== inc.updated_at && (
                      <div className={styles.traceMeta}>Created {formatLocalDateTime(inc.created_at)}</div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

    </div>
  );
}

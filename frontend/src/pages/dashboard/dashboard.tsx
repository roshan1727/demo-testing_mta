import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  PieChart, Pie, Cell, Tooltip, Legend, ResponsiveContainer,
  BarChart, Bar, XAxis, YAxis, CartesianGrid,
  LineChart, Line,
} from "recharts";
import {
  fetchDashboardKpi,
  fetchDashboardStatusBreakdown,
  fetchDashboardErrorDistribution,
  fetchDashboardTopIflows,
  fetchDashboardTimeline,
  fetchDashboardRecentFailures,
  fetchDashboardActiveIncidents,
} from "../../services/api.ts";
import { downloadCsv, formatLocalDateTime } from "../../utils/data-tools.ts";
import { tooltipJoin, tooltipProps, tooltipText } from "../../utils/tooltip-tools.ts";
import styles from "./dashboard.module.css";

// ── Colour palettes ────────────────────────────────────────────────────────────
const CHART_COLORS = ["#ff6b6b", "#4dabf7", "#ffd43b", "#69db7c", "#845ef7", "#f06595", "#74c0fc"];

// ── Formatters ────────────────────────────────────────────────────────────────
function formatODataDate(value: string | null | undefined): string {
  if (!value) return "-";
  const match = /\/Date\((\d+)\)\//.exec(value);
  if (!match) return value;
  return new Date(parseInt(match[1], 10)).toLocaleTimeString("en-GB", {
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  });
}

function formatISODate(value: string | null | undefined): string {
  if (!value) return "-";
  const d = new Date(value);
  if (isNaN(d.getTime())) return value;
  return d.toLocaleString("en-GB", {
    day: "2-digit", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  });
}

const INCIDENT_STATE: Record<string, string> = {
  RCA_COMPLETE: styles.stateSuccess,
  IN_PROGRESS:  styles.stateWarning,
  PENDING:      styles.stateNone,
  FAILED:       styles.stateError,
  FIX_APPLIED:  styles.stateSuccess,
};

// ── KPI card ──────────────────────────────────────────────────────────────────
function KpiCard({ header, subheader, value, unit, indicator, valueColor }: {
  header: string; subheader?: string; value: unknown;
  unit?: string; indicator?: "Up" | "Down"; valueColor?: "Good" | "Critical";
}) {
  const colorClass =
    valueColor === "Good"     ? styles.valueGood :
    valueColor === "Critical" ? styles.valueCritical : "";
  const arrow = indicator === "Up" ? " ↑" : indicator === "Down" ? " ↓" : "";

  return (
    <div
      className={styles.kpiCard}
      title={tooltipText(header, "Operational KPI derived from the live dashboard feeds.", `${String(value ?? "-")}${unit ? ` ${unit}` : ""}${arrow}`)}
    >
      <div className={styles.kpiHeader}>{header}</div>
      {subheader && <div className={styles.kpiSub}>{subheader}</div>}
      <div className={`${styles.kpiValue} ${colorClass}`}>
        {String(value ?? "-")}{unit ? ` ${unit}` : ""}{arrow}
      </div>
    </div>
  );
}

// ── Section title ─────────────────────────────────────────────────────────────
function SectionTitle({ title }: { title: string }) {
  return <h3 className={styles.sectionTitle} title={title}>{title}</h3>;
}

// ── Main component ────────────────────────────────────────────────────────────
export default function Dashboard() {
  const [searchParams] = useSearchParams();
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [tableQuery, setTableQuery] = useState("");
  const [incidentStatusFilter, setIncidentStatusFilter] = useState("ALL");
  const refreshInterval = autoRefresh ? 60_000 : false;

  const { data: kpi, refetch: refetchKpi, isFetching: isFetchingKpi, dataUpdatedAt: kpiUpdatedAt } = useQuery({ queryKey: ["dash-kpi"],       queryFn: fetchDashboardKpi,               refetchInterval: refreshInterval });
  const { data: status, refetch: refetchStatus, isFetching: isFetchingStatus, dataUpdatedAt: statusUpdatedAt } = useQuery({ queryKey: ["dash-status"],     queryFn: fetchDashboardStatusBreakdown,   refetchInterval: refreshInterval });
  const { data: errorDist, refetch: refetchErrorDist, isFetching: isFetchingErrorDist, dataUpdatedAt: errorUpdatedAt } = useQuery({ queryKey: ["dash-error"],      queryFn: fetchDashboardErrorDistribution, refetchInterval: refreshInterval });
  const { data: iflows, refetch: refetchIflows, isFetching: isFetchingIflows, dataUpdatedAt: iflowsUpdatedAt } = useQuery({ queryKey: ["dash-iflows"],     queryFn: fetchDashboardTopIflows,         refetchInterval: refreshInterval });
  const { data: timeline, refetch: refetchTimeline, isFetching: isFetchingTimeline, dataUpdatedAt: timelineUpdatedAt } = useQuery({ queryKey: ["dash-timeline"],   queryFn: fetchDashboardTimeline,          refetchInterval: refreshInterval });
  const { data: failures, refetch: refetchFailures, isFetching: isFetchingFailures, dataUpdatedAt: failuresUpdatedAt } = useQuery({ queryKey: ["dash-failures"],   queryFn: fetchDashboardRecentFailures,    refetchInterval: refreshInterval });
  const { data: incidents, refetch: refetchIncidents, isFetching: isFetchingIncidents, dataUpdatedAt: incidentsUpdatedAt } = useQuery({ queryKey: ["dash-incidents"],  queryFn: fetchDashboardActiveIncidents,   refetchInterval: refreshInterval });

  const k = (kpi ?? {}) as Record<string, unknown>;
  const statusData    = (status ?? []) as { status: string; count: number }[];
  const errorData     = ((errorDist as Record<string, unknown[]> | undefined)?.distribution ?? []) as { error_type: string; count: number }[];
  const iflowData     = ((iflows   as Record<string, unknown[]> | undefined)?.top_iflows   ?? []) as { iflow_name: string; failure_count: number }[];
  const timelineData  = ((timeline as Record<string, unknown[]> | undefined)?.series        ?? []) as { time: string; count: number }[];
  const recentFails   = ((failures as Record<string, unknown[]> | undefined)?.recent_failures    ?? []) as Record<string, unknown>[];
  const activeInc     = ((incidents as Record<string, unknown[]> | undefined)?.active_incidents  ?? []) as Record<string, unknown>[];
  const highlightedIncidentId = searchParams.get("incident") ?? "";
  const highlightedFailureGuid = searchParams.get("failure") ?? searchParams.get("guid") ?? "";
  const normalizedTableQuery = tableQuery.trim().toLowerCase();
  const filteredRecentFails = recentFails.filter((row) => {
    if (!normalizedTableQuery) return true;
    return [row.message_guid, row.iflow_name, row.status, row.error_preview]
      .some((value) => String(value ?? "").toLowerCase().includes(normalizedTableQuery));
  });
  const filteredActiveInc = activeInc.filter((row) => {
    const matchesStatus = incidentStatusFilter === "ALL" || String(row.status ?? "").toUpperCase() === incidentStatusFilter;
    if (!matchesStatus) return false;
    if (!normalizedTableQuery) return true;
    return [
      row.incident_id,
      row.message_guid,
      row.iflow_id,
      row.error_type,
      row.status,
      row.root_cause,
    ].some((value) => String(value ?? "").toLowerCase().includes(normalizedTableQuery));
  });
  const dashboardUpdatedAt = Math.max(
    kpiUpdatedAt,
    statusUpdatedAt,
    errorUpdatedAt,
    iflowsUpdatedAt,
    timelineUpdatedAt,
    failuresUpdatedAt,
    incidentsUpdatedAt
  );
  const isRefreshing = isFetchingKpi
    || isFetchingStatus
    || isFetchingErrorDist
    || isFetchingIflows
    || isFetchingTimeline
    || isFetchingFailures
    || isFetchingIncidents;

  useEffect(() => {
    const queryFromParams = searchParams.get("query")
      || searchParams.get("iflow")
      || searchParams.get("failure")
      || searchParams.get("incident")
      || "";
    const statusFromParams = searchParams.get("status");
    setTableQuery(queryFromParams);
    setIncidentStatusFilter(statusFromParams ? statusFromParams.toUpperCase() : "ALL");
  }, [searchParams]);

  async function handleRefreshAll() {
    await Promise.all([
      refetchKpi(),
      refetchStatus(),
      refetchErrorDist(),
      refetchIflows(),
      refetchTimeline(),
      refetchFailures(),
      refetchIncidents(),
    ]);
  }

  function handleExportRecentFailures() {
    downloadCsv("recent-failures.csv", filteredRecentFails, [
      { header: "Message GUID", value: (row) => row.message_guid },
      { header: "iFlow Name", value: (row) => row.iflow_name },
      { header: "Status", value: (row) => row.status },
      { header: "Time", value: (row) => row.log_end },
      { header: "Error Preview", value: (row) => row.error_preview },
    ]);
  }

  function handleExportActiveIncidents() {
    downloadCsv("active-incidents.csv", filteredActiveInc, [
      { header: "Incident ID", value: (row) => row.incident_id },
      { header: "Message GUID", value: (row) => row.message_guid },
      { header: "iFlow", value: (row) => row.iflow_id },
      { header: "Error Type", value: (row) => row.error_type },
      { header: "Status", value: (row) => row.status },
      { header: "Created At", value: (row) => row.created_at },
      { header: "Last Seen", value: (row) => row.last_seen },
      { header: "Occurrences", value: (row) => row.occurrence_count },
      { header: "RCA Confidence", value: (row) => row.rca_confidence },
    ]);
  }

  return (
    <div className={styles.page}>
      <div className={styles.pageHeader}>
        <div>
          <h2 className={styles.pageTitle}>Smart Monitoring</h2>
          <p className={styles.pageSubtitle}>
            Live operational visibility with client-side drill-down, refresh controls, and CSV exports.
          </p>
        </div>

        <div className={styles.pageActions}>
          <span className={styles.updatedAt}>
            {dashboardUpdatedAt > 0
              ? `Last refresh ${formatLocalDateTime(new Date(dashboardUpdatedAt).toISOString())}`
              : "Waiting for dashboard data"}
          </span>
          <button
            className={`${styles.controlBtn} ${autoRefresh ? styles.controlBtnActive : ""}`}
            onClick={() => setAutoRefresh((value) => !value)}
            title={autoRefresh ? "Automatic dashboard refresh is enabled every 60 seconds." : "Enable automatic refresh for all dashboard data sources."}
          >
            {autoRefresh ? "Auto refresh on" : "Auto refresh off"}
          </button>
          <button
            className={styles.primaryBtn}
            onClick={() => void handleRefreshAll()}
            disabled={isRefreshing}
            title="Refetch all dashboard cards, charts, and tables immediately."
          >
            {isRefreshing ? "Refreshing..." : "Refresh all"}
          </button>
        </div>
      </div>

      <div className={styles.tableControls}>
        <input
          className={styles.filterInput}
          placeholder="Search incidents and failures by GUID, iFlow, error, or status"
          value={tableQuery}
          onChange={(event) => setTableQuery(event.target.value)}
          title="Search both the recent failures table and active incidents table using GUIDs, iFlow names, statuses, or error text."
        />
        <select
          className={styles.filterSelect}
          value={incidentStatusFilter}
          onChange={(event) => setIncidentStatusFilter(event.target.value)}
          title="Limit the active incidents table to a specific incident lifecycle state."
        >
          <option value="ALL">All incident states</option>
          {Object.keys(INCIDENT_STATE).map((state) => (
            <option key={state} value={state}>{state}</option>
          ))}
        </select>
        <div className={styles.controlSummary} title={tooltipJoin("Current dashboard table totals.", `${filteredActiveInc.length} active incidents.`, `${filteredRecentFails.length} recent failures.`)}>
          <span>{filteredActiveInc.length} active incidents</span>
          <span>{filteredRecentFails.length} recent failures</span>
        </div>
      </div>

      {/* ── KPI Cards ── */}
      <div className={styles.kpiRow}>
        <KpiCard header="Failed Messages" subheader="Live" value={k.total_failed_messages} />
        <KpiCard header="Total Incidents" value={k.total_incidents} />
        <KpiCard header="In Progress" value={k.in_progress} />
        <KpiCard header="Fix Failed" value={k.fix_failed} indicator="Down" valueColor="Critical" />
        <KpiCard header="Auto Fixed" value={k.auto_fixed} indicator="Up" valueColor="Good" />
        <KpiCard header="Pending Approval" value={k.pending_approval} />
        <KpiCard header="Auto Fix Rate" value={k.auto_fix_rate} />
        <KpiCard header="Avg Resolution Time" subheader="minutes" value={k.avg_resolution_time_minutes} unit="min" />
        <KpiCard header="RCA Coverage" value={k.rca_coverage_percent} unit="%" indicator="Up" valueColor="Good" />
      </div>

      {/* ── Status Breakdown ── */}
      <div className={styles.chartBlock} title="Breakdown of active incident states across the current dashboard data set.">
        <SectionTitle title="Status Breakdown" />
        <ResponsiveContainer width="50%" height={300}>
          <PieChart>
            <Pie data={statusData} dataKey="count" nameKey="status" label>
              {statusData.map((_, i) => (
                <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
              ))}
            </Pie>
            <Tooltip />
            <Legend />
          </PieChart>
        </ResponsiveContainer>
      </div>

      {/* ── Error Distribution + Top Failing iFlows ── */}
      <div className={styles.chartsRow}>
        <div className={styles.chartHalf} title="Distribution of error categories in the current monitoring feed.">
          <SectionTitle title="Error Distribution" />
          <ResponsiveContainer width="100%" height={300}>
            <PieChart>
              <Pie data={errorData} dataKey="count" nameKey="error_type" innerRadius="40%" outerRadius="70%" label>
                {errorData.map((_, i) => (
                  <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                ))}
              </Pie>
              <Tooltip />
              <Legend />
            </PieChart>
          </ResponsiveContainer>
        </div>

        <div className={styles.chartHalf} title="Top iFlows ranked by failure count.">
          <SectionTitle title="Top Failing iFlows" />
          <ResponsiveContainer width="100%" height={300}>
            <BarChart data={iflowData} layout="vertical" margin={{ left: 20 }}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis type="number" />
              <YAxis type="category" dataKey="iflow_name" width={120} tick={{ fontSize: 11 }} />
              <Tooltip />
              <Bar dataKey="failure_count" name="Failures" fill="#4dabf7" />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* ── Failures Over Time ── */}
      <div className={styles.chartBlock} title="Timeline of failure counts over recent observation intervals.">
        <SectionTitle title="Failures Over Time" />
        <ResponsiveContainer width="100%" height={300}>
          <LineChart data={timelineData} margin={{ left: 10, right: 10 }}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis dataKey="time" tick={{ fontSize: 11 }} />
            <YAxis />
            <Tooltip />
            <Line type="monotone" dataKey="count" name="Failures" stroke="#ff6b6b" strokeWidth={2} dot={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>

      {/* ── Recent Failed Messages ── */}
      <div className={styles.tableBlock}>
        <div className={styles.blockHeader}>
          <SectionTitle title="Recent Failed Messages" />
          <button className={styles.secondaryBtn} onClick={handleExportRecentFailures} title="Download the currently visible recent failures as a CSV file.">
            Export CSV
          </button>
        </div>
        <div className={styles.tableWrapper}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th title="Unique identifier of the failed message.">Message GUID</th>
                <th title="Integration flow where the failure occurred.">iFlow Name</th>
                <th title="Current message processing status.">Status</th>
                <th title="Time of the failure event.">Time</th>
                <th title="Short error summary from the message log.">Error Preview</th>
              </tr>
            </thead>
            <tbody>
              {filteredRecentFails.length === 0 ? (
                <tr><td colSpan={5} className={styles.emptyCell}>No data</td></tr>
              ) : (
                filteredRecentFails.map((row, i) => (
                  <tr
                    key={i}
                    className={String(row.message_guid ?? "") === highlightedFailureGuid ? styles.highlightedRow : ""}
                    title={tooltipJoin("Failed message record.", `GUID ${String(row.message_guid ?? "-")}.`, `iFlow ${String(row.iflow_name ?? "-")}.`, `Status ${String(row.status ?? "-")}.`)}
                  >
                    <td className={styles.mono}>{String(row.message_guid ?? "-")}</td>
                    <td>{String(row.iflow_name ?? "-")}</td>
                    <td><span className={styles.statusError}>{String(row.status ?? "-")}</span></td>
                    <td>{formatODataDate(row.log_end as string)}</td>
                    <td className={styles.errorPreview}>{String(row.error_preview ?? "-")}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* ── Active Incidents ── */}
      <div className={styles.tableBlock}>
        <div className={styles.blockHeader}>
          <SectionTitle title="Active Incidents" />
          <button className={styles.secondaryBtn} onClick={handleExportActiveIncidents} title="Download the currently visible active incidents as a CSV file.">
            Export CSV
          </button>
        </div>
        <div className={styles.tableWrapper}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th title="Internal incident identifier.">Incident ID</th>
                <th title="Message GUID linked to the incident.">Message GUID</th>
                <th title="Integration flow affected by the incident.">iFlow</th>
                <th title="Detected error classification.">Error Type</th>
                <th title="Current remediation state of the incident.">Status</th>
                <th title="When the incident was first recorded.">Created At</th>
                <th title="Most recent timestamp observed for this incident.">Last Seen</th>
                <th title="Number of times this incident pattern was seen.">Occurrences</th>
                <th title="Model confidence for the root cause analysis.">RCA Confidence</th>
              </tr>
            </thead>
            <tbody>
              {filteredActiveInc.length === 0 ? (
                <tr><td colSpan={9} className={styles.emptyCell}>No data</td></tr>
              ) : (
                filteredActiveInc.map((row, i) => {
                  const stateClass = INCIDENT_STATE[String(row.status ?? "")] ?? styles.stateNone;
                  return (
                    <tr
                      key={i}
                      className={String(row.incident_id ?? "") === highlightedIncidentId ? styles.highlightedRow : ""}
                      title={tooltipJoin("Active incident record.", `Incident ${String(row.incident_id ?? "-")}.`, `iFlow ${String(row.iflow_id ?? "-")}.`, `Status ${String(row.status ?? "-")}.`, `Occurrences ${String(row.occurrence_count ?? "-")}.`)}
                    >
                      <td className={styles.mono} title="Internal incident identifier.">{String(row.incident_id ?? "-")}</td>
                      <td className={styles.mono} title="Message GUID linked to this incident.">{String(row.message_guid ?? "-")}</td>
                      <td title="Affected integration flow.">{String(row.iflow_id ?? "-")}</td>
                      <td title="Error type associated with this incident.">{String(row.error_type ?? "-")}</td>
                      <td><span className={`${styles.statusBadge} ${stateClass}`} title="Current incident remediation state.">{String(row.status ?? "-")}</span></td>
                      <td>{formatISODate(row.created_at as string)}</td>
                      <td>{formatISODate(row.last_seen as string)}</td>
                      <td>{String(row.occurrence_count ?? "-")}</td>
                      <td>{String(row.rca_confidence ?? "-")}</td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

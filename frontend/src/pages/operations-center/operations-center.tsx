import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  fetchDashboardActiveIncidents,
  fetchDashboardKpi,
  fetchDashboardRecentFailures,
  fetchDashboardTopIflows,
  fetchMonitorMessages,
  fetchPipelineStatus,
} from "../../services/api.ts";
import type { IMonitorMessage } from "../../types/index.ts";
import { downloadCsv, formatLocalDateTime } from "../../utils/data-tools.ts";
import { tooltipJoin, tooltipText } from "../../utils/tooltip-tools.ts";
import styles from "./operations-center.module.css";

type ActionTone = "critical" | "warning" | "info" | "good";

interface ActionItem {
  title: string;
  description: string;
  cta: string;
  route: string;
  tone: ActionTone;
}

interface TopIflow {
  iflow_name: string;
  failure_count: number;
}

function toNumber(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatODataDate(value: string | null | undefined): string {
  if (!value) return "-";
  const match = /\/Date\((\d+)\)\//.exec(value);
  if (!match) return value;
  return new Date(Number(match[1])).toLocaleString();
}

export default function OperationsCenter() {
  const navigate = useNavigate();
  const [autoRefresh, setAutoRefresh] = useState(true);
  const refreshInterval = autoRefresh ? 30_000 : false;

  function openDashboard(params?: Record<string, string>) {
    const search = new URLSearchParams(params);
    navigate(search.size > 0 ? `/dashboard?${search.toString()}` : "/dashboard");
  }

  function openObservability(params?: Record<string, string>) {
    const search = new URLSearchParams(params);
    navigate(search.size > 0 ? `/observability?${search.toString()}` : "/observability");
  }

  const {
    data: kpiData,
    refetch: refetchKpi,
    dataUpdatedAt: kpiUpdatedAt,
    isFetching: kpiFetching,
  } = useQuery({
    queryKey: ["operations-kpi"],
    queryFn: fetchDashboardKpi,
    refetchInterval: refreshInterval,
  });

  const {
    data: topIflowsData,
    refetch: refetchTopIflows,
    dataUpdatedAt: iflowsUpdatedAt,
    isFetching: iflowsFetching,
  } = useQuery({
    queryKey: ["operations-top-iflows"],
    queryFn: fetchDashboardTopIflows,
    refetchInterval: refreshInterval,
  });

  const {
    data: incidentsData,
    refetch: refetchIncidents,
    dataUpdatedAt: incidentsUpdatedAt,
    isFetching: incidentsFetching,
  } = useQuery({
    queryKey: ["operations-active-incidents"],
    queryFn: fetchDashboardActiveIncidents,
    refetchInterval: refreshInterval,
  });

  const {
    data: recentFailuresData,
    refetch: refetchRecentFailures,
    dataUpdatedAt: failuresUpdatedAt,
    isFetching: failuresFetching,
  } = useQuery({
    queryKey: ["operations-recent-failures"],
    queryFn: fetchDashboardRecentFailures,
    refetchInterval: refreshInterval,
  });

  const {
    data: pipelineData,
    refetch: refetchPipeline,
    dataUpdatedAt: pipelineUpdatedAt,
    isFetching: pipelineFetching,
  } = useQuery({
    queryKey: ["operations-pipeline-status"],
    queryFn: fetchPipelineStatus,
    refetchInterval: refreshInterval,
  });

  const {
    data: monitorData,
    refetch: refetchMonitor,
    dataUpdatedAt: monitorUpdatedAt,
    isFetching: monitorFetching,
  } = useQuery({
    queryKey: ["operations-monitor-messages"],
    queryFn: fetchMonitorMessages,
    refetchInterval: refreshInterval,
  });

  const kpi = (kpiData ?? {}) as Record<string, unknown>;
  const topIflows = ((topIflowsData as Record<string, unknown[]> | undefined)?.top_iflows ?? []) as TopIflow[];
  const activeIncidents = ((incidentsData as Record<string, unknown[]> | undefined)?.active_incidents ?? []) as Record<string, unknown>[];
  const recentFailures = ((recentFailuresData as Record<string, unknown[]> | undefined)?.recent_failures ?? []) as Record<string, unknown>[];
  const monitorMessages = ((monitorData?.messages ?? []) as IMonitorMessage[]);
  const isRefreshing = kpiFetching || iflowsFetching || incidentsFetching || failuresFetching || pipelineFetching || monitorFetching;
  const updatedAt = Math.max(
    kpiUpdatedAt,
    iflowsUpdatedAt,
    incidentsUpdatedAt,
    failuresUpdatedAt,
    pipelineUpdatedAt,
    monitorUpdatedAt
  );

  const monitorStatusBreakdown = useMemo(() => {
    const counts = monitorMessages.reduce<Record<string, number>>((acc, message) => {
      const key = (message.status || "UNKNOWN").toUpperCase();
      acc[key] = (acc[key] || 0) + 1;
      return acc;
    }, {});
    return Object.entries(counts)
      .map(([status, count]) => ({ status, count }))
      .sort((left, right) => right.count - left.count)
      .slice(0, 5);
  }, [monitorMessages]);

  const recommendations = useMemo<ActionItem[]>(() => {
    const items: ActionItem[] = [];

    if (!pipelineData?.pipeline_running) {
      items.push({
        title: "Pipeline is currently stopped",
        description: "Autonomous remediation is paused. New failures will accumulate without agent processing until the pipeline is restarted.",
        cta: "Open Pipeline",
        route: "/pipeline",
        tone: "critical",
      });
    }

    if (toNumber(kpi.pending_approval) > 0) {
      items.push({
        title: "Pending approvals need operator review",
        description: `${kpi.pending_approval} fixes are waiting for a human decision before deployment can continue.`,
        cta: "Review in Dashboard",
        route: "/dashboard",
        tone: "warning",
      });
    }

    if (toNumber(kpi.fix_failed) > 0) {
      items.push({
        title: "Automated fix attempts failed",
        description: `${kpi.fix_failed} remediation runs failed. Observability is the fastest path to inspect RCA and retry safely.`,
        cta: "Inspect Observability",
        route: "/observability",
        tone: "critical",
      });
    }

    if (activeIncidents.length > 0) {
      items.push({
        title: "There are active incidents to triage",
        description: `${activeIncidents.length} incidents are still open. Prioritize the oldest or most repeated iFlow failures first.`,
        cta: "Open Incident Feed",
        route: "/observability",
        tone: "info",
      });
    }

    if (topIflows[0]) {
      items.push({
        title: `Hotspot: ${topIflows[0].iflow_name}`,
        description: `${topIflows[0].failure_count} failures are currently concentrated in this iFlow, making it the main instability driver.`,
        cta: "Review Hotspots",
        route: "/dashboard",
        tone: "warning",
      });
    }

    if (items.length === 0) {
      items.push({
        title: "System is stable",
        description: "No urgent operator actions were derived from the current monitoring signals. Continue watching the live pipeline and recent failures.",
        cta: "Open Dashboard",
        route: "/dashboard",
        tone: "good",
      });
    }

    return items.slice(0, 4);
  }, [activeIncidents.length, kpi.fix_failed, kpi.pending_approval, pipelineData?.pipeline_running, topIflows]);

  const metricCards = [
    {
      label: "Autonomous Pipeline",
      value: pipelineData?.pipeline_running ? "Running" : "Stopped",
      detail: pipelineData?.aem_connected ? "AEM connected" : "AEM disconnected",
      tone: pipelineData?.pipeline_running ? "good" : "critical",
    },
    {
      label: "Failed Messages",
      value: String(kpi.total_failed_messages ?? "-"),
      detail: "Current live count",
      tone: toNumber(kpi.total_failed_messages) > 0 ? "critical" : "good",
    },
    {
      label: "Active Incidents",
      value: String(activeIncidents.length),
      detail: "Open remediation items",
      tone: activeIncidents.length > 0 ? "warning" : "good",
    },
    {
      label: "Auto Fix Rate",
      value: `${kpi.auto_fix_rate ?? "-"}`,
      detail: "Observed automation success",
      tone: toNumber(kpi.auto_fix_rate) >= 70 ? "good" : "info",
    },
    {
      label: "Pending Approval",
      value: String(kpi.pending_approval ?? "-"),
      detail: "Waiting for human review",
      tone: toNumber(kpi.pending_approval) > 0 ? "warning" : "good",
    },
    {
      label: "Monitor Feed",
      value: String(monitorMessages.length),
      detail: "Messages in current feed",
      tone: monitorMessages.length > 0 ? "info" : "good",
    },
  ];

  async function handleRefreshAll() {
    await Promise.all([
      refetchKpi(),
      refetchTopIflows(),
      refetchIncidents(),
      refetchRecentFailures(),
      refetchPipeline(),
      refetchMonitor(),
    ]);
  }

  function handleExportSnapshot() {
    downloadCsv("operations-active-incidents.csv", activeIncidents, [
      { header: "Incident ID", value: (row) => row.incident_id },
      { header: "Message GUID", value: (row) => row.message_guid },
      { header: "iFlow", value: (row) => row.iflow_id },
      { header: "Error Type", value: (row) => row.error_type },
      { header: "Status", value: (row) => row.status },
      { header: "Occurrences", value: (row) => row.occurrence_count },
      { header: "Created At", value: (row) => row.created_at },
      { header: "Last Seen", value: (row) => row.last_seen },
    ]);
  }

  return (
    <div className={styles.page}>
      <div className={styles.hero}>
        <div>
          <div className={styles.eyebrow}>Operations Center</div>
          <h1 className={styles.pageTitle}>One page for live operating context</h1>
          <p className={styles.pageSubtitle}>
            This view combines monitoring, pipeline health, hotspots, and operator actions so you can decide where to intervene without switching across pages first.
          </p>
        </div>

        <div className={styles.heroActions}>
          <span className={styles.updatedAt}>
            {updatedAt > 0 ? `Last refresh ${formatLocalDateTime(new Date(updatedAt).toISOString())}` : "Waiting for live data"}
          </span>
          <button
            className={`${styles.secondaryBtn} ${autoRefresh ? styles.secondaryBtnActive : ""}`}
            onClick={() => setAutoRefresh((value) => !value)}
            title={autoRefresh ? "Automatic operations refresh is enabled every 30 seconds." : "Enable automatic refresh for the operations center."}
          >
            {autoRefresh ? "Auto refresh on" : "Auto refresh off"}
          </button>
          <button className={styles.secondaryBtn} onClick={() => void handleRefreshAll()} disabled={isRefreshing} title="Refetch all operations center feeds and derived summaries now.">
            {isRefreshing ? "Refreshing..." : "Refresh all"}
          </button>
          <button className={styles.primaryBtn} onClick={handleExportSnapshot} disabled={activeIncidents.length === 0} title="Download the active incident snapshot used on this page.">
            Export incident snapshot
          </button>
        </div>
      </div>

      <div className={styles.metricGrid}>
        {metricCards.map((card) => (
          <div
            key={card.label}
            className={`${styles.metricCard} ${styles[`metric-${card.tone}`]}`}
            title={tooltipText(card.label, card.detail, card.value)}
          >
            <span className={styles.metricLabel}>{card.label}</span>
            <span className={styles.metricValue}>{card.value}</span>
            <span className={styles.metricDetail}>{card.detail}</span>
          </div>
        ))}
      </div>

      <div className={styles.mainGrid}>
        <section className={styles.panel}>
          <div className={styles.panelHeader}>
            <div>
              <h2 className={styles.panelTitle}>Recommended Actions</h2>
              <p className={styles.panelMeta}>Derived from live KPIs and current pipeline state.</p>
            </div>
          </div>

          <div className={styles.actionList}>
            {recommendations.map((action) => (
              <div key={action.title} className={`${styles.actionCard} ${styles[`action-${action.tone}`]}`}>
                <div>
                  <h3 className={styles.actionTitle}>{action.title}</h3>
                  <p className={styles.actionDescription}>{action.description}</p>
                </div>
                <button className={styles.inlineActionBtn} onClick={() => navigate(action.route)} title={tooltipJoin(action.description, `Navigate to ${action.route}.`)}>
                  {action.cta}
                </button>
              </div>
            ))}
          </div>
        </section>

        <section className={styles.panel}>
          <div className={styles.panelHeader}>
            <div>
              <h2 className={styles.panelTitle}>Quick Links</h2>
              <p className={styles.panelMeta}>Jump directly into the most relevant workflows.</p>
            </div>
          </div>

          <div className={styles.linkGrid}>
            {[
              { label: "Open Dashboard", hint: "KPIs, breakdowns, and incidents", route: "/dashboard" },
              { label: "Inspect Observability", hint: "Message details and AI diagnosis", route: "/observability" },
              { label: "Manage Pipeline", hint: "Agent health, queues, and trace", route: "/pipeline" },
              { label: "Ask Orchestrator", hint: "Chat-based investigation and guidance", route: "/orchestrator" },
            ].map((link) => (
              <button key={link.route} className={styles.linkCard} onClick={() => navigate(link.route)} title={tooltipJoin(link.hint, `Navigate to ${link.route}.`)}>
                <span className={styles.linkLabel}>{link.label}</span>
                <span className={styles.linkHint}>{link.hint}</span>
              </button>
            ))}
          </div>
        </section>
      </div>

      <div className={styles.secondaryGrid}>
        <section className={styles.panel}>
          <div className={styles.panelHeader}>
            <div>
              <h2 className={styles.panelTitle}>Hotspot iFlows</h2>
              <p className={styles.panelMeta}>Highest failure concentration based on the dashboard hotspot feed.</p>
            </div>
            <button className={styles.inlineLinkBtn} onClick={() => openDashboard()} title="Open the full dashboard view for deeper hotspot analysis.">Open Dashboard</button>
          </div>

          <div className={styles.hotspotList}>
            {topIflows.slice(0, 5).map((iflow) => (
              <button
                key={iflow.iflow_name}
                className={`${styles.hotspotRow} ${styles.interactiveRow}`}
                onClick={() => openDashboard({ query: iflow.iflow_name })}
                title={tooltipJoin("Hotspot iFlow.", iflow.iflow_name, `${iflow.failure_count} failures detected.`, "Open the dashboard filtered to this iFlow.")}
              >
                <div>
                  <div className={styles.hotspotName}>{iflow.iflow_name}</div>
                  <div className={styles.hotspotMeta}>{iflow.failure_count} failures detected</div>
                </div>
                <div className={styles.hotspotBarTrack}>
                  <div
                    className={styles.hotspotBarFill}
                    style={{ width: `${Math.max(15, (iflow.failure_count / Math.max(topIflows[0]?.failure_count || 1, 1)) * 100)}%` }}
                  />
                </div>
              </button>
            ))}
            {topIflows.length === 0 && <div className={styles.emptyState}>No hotspot iFlow data available yet.</div>}
          </div>
        </section>

        <section className={styles.panel}>
          <div className={styles.panelHeader}>
            <div>
              <h2 className={styles.panelTitle}>Monitor Status Mix</h2>
              <p className={styles.panelMeta}>Top message states in the current observability feed.</p>
            </div>
            <button className={styles.inlineLinkBtn} onClick={() => openObservability()} title="Open the observability page to inspect message-level status details.">Open Observability</button>
          </div>

          <div className={styles.statusList}>
            {monitorStatusBreakdown.map((item) => (
              <button
                key={item.status}
                className={`${styles.statusRow} ${styles.interactiveRow}`}
                onClick={() => openObservability({ status: item.status })}
                title={tooltipJoin("Monitor status bucket.", `${item.status} messages: ${item.count}.`, "Open observability filtered to this status.")}
              >
                <span className={styles.statusLabel}>{item.status}</span>
                <div className={styles.statusBarTrack}>
                  <div
                    className={styles.statusBarFill}
                    style={{ width: `${Math.max(10, (item.count / Math.max(monitorStatusBreakdown[0]?.count || 1, 1)) * 100)}%` }}
                  />
                </div>
                <span className={styles.statusCount}>{item.count}</span>
              </button>
            ))}
            {monitorStatusBreakdown.length === 0 && <div className={styles.emptyState}>No monitor messages available yet.</div>}
          </div>
        </section>
      </div>

      <div className={styles.secondaryGrid}>
        <section className={styles.panel}>
          <div className={styles.panelHeader}>
            <div>
              <h2 className={styles.panelTitle}>Active Incidents</h2>
              <p className={styles.panelMeta}>The most recent open incidents that still need action.</p>
            </div>
            <button className={styles.inlineLinkBtn} onClick={() => openDashboard()} title="Open the dashboard active incidents table.">See all</button>
          </div>

          <div className={styles.tableWrapper}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Incident</th>
                  <th>iFlow</th>
                  <th>Status</th>
                  <th>Occurrences</th>
                </tr>
              </thead>
              <tbody>
                {activeIncidents.slice(0, 6).map((incident, index) => (
                  <tr
                    key={`${incident.incident_id ?? index}`}
                    className={styles.clickableTableRow}
                    onClick={() => openDashboard({
                      incident: String(incident.incident_id ?? ""),
                      status: String(incident.status ?? ""),
                      query: String(incident.iflow_id ?? incident.message_guid ?? ""),
                    })}
                    title={tooltipJoin("Active incident.", `Incident ${String(incident.incident_id ?? "-")}.`, `Status ${String(incident.status ?? "-")}.`, "Open the dashboard filtered to this incident.")}
                  >
                    <td>{String(incident.incident_id ?? "-")}</td>
                    <td>{String(incident.iflow_id ?? "-")}</td>
                    <td>{String(incident.status ?? "-")}</td>
                    <td>{String(incident.occurrence_count ?? "-")}</td>
                  </tr>
                ))}
                {activeIncidents.length === 0 && (
                  <tr>
                    <td colSpan={4} className={styles.emptyCell}>No active incidents right now.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className={styles.panel}>
          <div className={styles.panelHeader}>
            <div>
              <h2 className={styles.panelTitle}>Recent Failed Messages</h2>
              <p className={styles.panelMeta}>Latest failures entering the monitoring surface.</p>
            </div>
            <button className={styles.inlineLinkBtn} onClick={() => openObservability()} title="Open observability to investigate recent failed messages in detail.">Investigate</button>
          </div>

          <div className={styles.tableWrapper}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Message GUID</th>
                  <th>iFlow</th>
                  <th>Time</th>
                </tr>
              </thead>
              <tbody>
                {recentFailures.slice(0, 6).map((failure, index) => (
                  <tr
                    key={`${failure.message_guid ?? index}`}
                    className={styles.clickableTableRow}
                    onClick={() => openObservability({
                      guid: String(failure.message_guid ?? ""),
                      query: String(failure.iflow_name ?? ""),
                    })}
                    title={tooltipJoin("Recent failed message.", `GUID ${String(failure.message_guid ?? "-")}.`, `iFlow ${String(failure.iflow_name ?? "-")}.`, "Open observability focused on this failure.")}
                  >
                    <td>{String(failure.message_guid ?? "-")}</td>
                    <td>{String(failure.iflow_name ?? "-")}</td>
                    <td>{formatODataDate(failure.log_end as string)}</td>
                  </tr>
                ))}
                {recentFailures.length === 0 && (
                  <tr>
                    <td colSpan={3} className={styles.emptyCell}>No recent failed messages available.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
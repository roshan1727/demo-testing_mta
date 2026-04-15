import { useState, useMemo, useRef, useEffect, useCallback } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  fetchMonitorMessages,
  fetchMonitorMessageDetail,
  applyMessageFix,
  fetchFixStatus,
} from "../../services/api.ts";
import type { IFixStatus } from "../../services/api.ts";
import type { IMonitorMessage, IFilterState } from "../../types/index.ts";
import { downloadCsv, formatLocalDateTime, getDateValue } from "../../utils/data-tools.ts";
import { tooltipJoin, tooltipText } from "../../utils/tooltip-tools.ts";
import styles from "./observability.module.css";

const STATUS_CONFIG: Record<string, { label: string; color: string; bg: string; dot: string }> = {
  FAILED:     { label: "Failed",     color: "#dc2626", bg: "#fee2e2", dot: "#ef4444" },
  SUCCESS:    { label: "Success",    color: "#16a34a", bg: "#dcfce7", dot: "#22c55e" },
  PROCESSING: { label: "Processing", color: "#2563eb", bg: "#dbeafe", dot: "#3b82f6" },
  RETRY:      { label: "Retry",      color: "#d97706", bg: "#fef3c7", dot: "#f59e0b" },
};

function StatusPill({ status }: { status: string }) {
  const cfg = STATUS_CONFIG[status?.toUpperCase()] ?? { label: status, color: "#6b7280", bg: "#f3f4f6", dot: "#9ca3af" };
  return (
    <span className={styles.statusPill} style={{ color: cfg.color, background: cfg.bg }} title={tooltipText(`${cfg.label} status`, "Current message state in the observability feed.")}>
      <span className={styles.statusDot} style={{ background: cfg.dot }} />
      {cfg.label}
    </span>
  );
}

const INITIAL_FILTERS: IFilterState = {
  statuses: [], types: [], artifacts: [],
  dateFrom: "", dateTo: "", idQuery: "", searchQuery: "",
};

export default function Observability() {
  const [searchParams] = useSearchParams();
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [filters, setFilters] = useState<IFilterState>(INITIAL_FILTERS);
  const [selected, setSelected] = useState<IMonitorMessage | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [rcaPending, setRcaPending] = useState(false);
  const [fixState, setFixState] = useState<"idle" | "loading" | "polling" | "success" | "pending_approval" | "error">("idle");
  const [fixStatus, setFixStatus] = useState<IFixStatus | null>(null);
  const [fixError, setFixError] = useState<string>("");
  const rcaPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const fixPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const fixPollCount = useRef(0);

  // Statuses the backend actually sets — frontend was checking "FIX_APPLIED" which never happens
  const FIX_SUCCESS_STATUSES = new Set(["AUTO_FIXED", "HUMAN_FIXED", "FIX_APPLIED_PENDING_VERIFICATION"]);
  const FIX_FAILURE_STATUSES = new Set(["FIX_FAILED"]);
  const FIX_APPROVAL_STATUSES = new Set(["PENDING_APPROVAL"]);

  const { data, isLoading, refetch, isFetching, dataUpdatedAt } = useQuery({
    queryKey: ["monitor-messages"],
    queryFn: fetchMonitorMessages,
    refetchInterval: autoRefresh ? 60_000 : false,
  });

  const allMessages = (data?.messages || []) as IMonitorMessage[];
  const availableTypes = Array.from(new Set(allMessages
    .map((message) => (message.error_type || message.message_type || "").trim())
    .filter(Boolean))).sort((left, right) => left.localeCompare(right));
  const availableArtifacts = Array.from(new Set(allMessages
    .map((message) => (message.artifact_id || message.iflow_display || "").trim())
    .filter(Boolean))).sort((left, right) => left.localeCompare(right));

  const messages = useMemo(() => {
    return allMessages.filter((m) => {
      if (filters.statuses.length && !filters.statuses.includes(m.status?.toUpperCase())) return false;
      if (filters.types.length) {
        const messageType = (m.error_type || m.message_type || "").trim().toLowerCase();
        if (!filters.types.some((type) => type.toLowerCase() === messageType)) return false;
      }
      if (filters.artifacts.length) {
        const artifact = (m.artifact_id || m.iflow_display || "").trim().toLowerCase();
        if (!filters.artifacts.some((value) => value.toLowerCase() === artifact)) return false;
      }
      const messageDate = getDateValue(m.log_end || m.log_start || m.updatedAt);
      if (filters.dateFrom) {
        const from = new Date(`${filters.dateFrom}T00:00:00`).getTime();
        if (messageDate == null || messageDate < from) return false;
      }
      if (filters.dateTo) {
        const to = new Date(`${filters.dateTo}T23:59:59.999`).getTime();
        if (messageDate == null || messageDate > to) return false;
      }
      if (filters.searchQuery) {
        const q = filters.searchQuery.toLowerCase();
        if (!(m.iflow_display || m.title || "").toLowerCase().includes(q)) return false;
      }
      if (filters.idQuery) {
        const q = filters.idQuery.toLowerCase();
        if (!(m.message_guid || "").toLowerCase().includes(q) &&
            !(m.iflow_display || "").toLowerCase().includes(q)) return false;
      }
      return true;
    });
  }, [allMessages, filters]);

  const counts = useMemo(() => {
    const result: Record<string, number> = { FAILED: 0, SUCCESS: 0, PROCESSING: 0, RETRY: 0 };
    allMessages.forEach((m) => { const s = m.status?.toUpperCase(); if (s in result) result[s]++; });
    return result;
  }, [allMessages]);

  function toggleFilterValue(key: "statuses" | "types" | "artifacts", value: string) {
    setFilters((current) => ({
      ...current,
      [key]: current[key].includes(value)
        ? current[key].filter((item) => item !== value)
        : [...current[key], value],
    }));
  }

  function removeFilterValue(key: "statuses" | "types" | "artifacts", value: string) {
    setFilters((current) => ({
      ...current,
      [key]: current[key].filter((item) => item !== value),
    }));
  }

  function handleExportMessages() {
    downloadCsv("observability-messages.csv", messages, [
      { header: "Message GUID", value: (row) => row.message_guid },
      { header: "iFlow", value: (row) => row.iflow_display || row.iflow_name || row.title },
      { header: "Status", value: (row) => row.status },
      { header: "Message Type", value: (row) => row.message_type || row.error_type },
      { header: "Artifact", value: (row) => row.artifact_id },
      { header: "Duration", value: (row) => row.duration },
      { header: "Updated", value: (row) => row.log_end || row.log_start || row.updatedAt },
      { header: "Error", value: (row) => row.error_message || row.errorMessage },
    ]);
  }

  function _stopFixPoll() {
    if (fixPollRef.current) { clearInterval(fixPollRef.current); fixPollRef.current = null; }
  }

  function _startFixPolling(incidentId: string) {
    _stopFixPoll();
    fixPollCount.current = 0;
    fixPollRef.current = setInterval(async () => {
      fixPollCount.current += 1;
      // Timeout after 5 minutes (100 × 3s polls)
      if (fixPollCount.current > 100) {
        setFixState("error");
        setFixError("Fix timed out after 5 minutes. Check the pipeline logs.");
        _stopFixPoll();
        return;
      }
      try {
        const s = await fetchFixStatus(incidentId);
        setFixStatus(s);
        if (FIX_SUCCESS_STATUSES.has(s.status)) {
          setFixState("success");
          _stopFixPoll();
        } else if (FIX_FAILURE_STATUSES.has(s.status)) {
          setFixState("error");
          setFixError(s.fix_summary || "Fix failed. Check the incident logs for details.");
          _stopFixPoll();
        } else if (FIX_APPROVAL_STATUSES.has(s.status)) {
          setFixState("pending_approval");
          _stopFixPoll();
        }
      } catch { /* keep polling */ }
    }, 3000);
  }

  async function handleApplyFix() {
    if (!selected?.message_guid) return;
    setFixState("loading");
    setFixStatus(null);
    setFixError("");
    try {
      const res = await applyMessageFix(selected.message_guid);
      // Sync path (fix completed immediately)
      if (FIX_SUCCESS_STATUSES.has(res.status ?? "")) {
        setFixState("success");
      } else if (FIX_FAILURE_STATUSES.has(res.status ?? "")) {
        setFixState("error");
        setFixError(res.summary || "Fix failed.");
      } else if (FIX_APPROVAL_STATUSES.has(res.status ?? "")) {
        setFixState("pending_approval");
      // Async path (background job) — start polling
      } else if (res.incident_id) {
        setFixState("polling");
        _startFixPolling(res.incident_id);
      } else {
        setFixState("error");
        setFixError("Unexpected response from server.");
      }
    } catch (err) {
      console.error("[ApplyFix]", err);
      setFixState("error");
      setFixError(err instanceof Error ? err.message : "Request failed.");
    }
  }

  // Stop fix poll when selecting a different message
  useEffect(() => { return () => _stopFixPoll(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  function _applyDetail(base: IMonitorMessage, d: Record<string, unknown>): IMonitorMessage {
    const err = (d.error_details || {}) as Record<string, unknown>;
    const ai  = (d.ai_recommendation || {}) as Record<string, unknown>;
    const pr  = ((d.properties || {}) as Record<string, Record<string, unknown>>).message || {};
    return {
      ...base, ...(d as unknown as IMonitorMessage),
      error_message:      (err.error_message as string) || base.errorMessage || "",
      diagnosis:          (ai.diagnosis as string)      || base.diagnosis    || "",
      proposed_fix:       (ai.proposed_fix as string)   || "",
      confidence_display: (ai.confidence_display as string) || base.confidence || "",
      sender:             (pr.sender as string)         || "N/A",
      receiver:           (pr.receiver as string)       || "N/A",
      message_id:         (pr.message_id as string)     || "",
      correlation_id:     (pr.correlation_id as string) || "",
      iflow_name:         (pr.interface_iflow as string) || "",
    };
  }

  const highlightedGuid = searchParams.get("guid") ?? "";

  const handleSelect = useCallback(async (msg: IMonitorMessage) => {
    // Clear any existing polls
    if (rcaPollRef.current) { clearInterval(rcaPollRef.current); rcaPollRef.current = null; }
    _stopFixPoll();
    setSelected(msg);
    setFixState("idle");
    setFixStatus(null);
    setFixError("");
    setRcaPending(false);
    if (!msg.message_guid) return;
    setDetailLoading(true);
    try {
      const d = await fetchMonitorMessageDetail(msg.message_guid) as Record<string, unknown>;
      setSelected(_applyDetail(msg, d));
      // If RCA is running in the background, poll every 4 s until it's done
      if (d.rca_pending) {
        setRcaPending(true);
      }
    } catch { /* keep existing */ } finally { setDetailLoading(false); }
  }, []);

  useEffect(() => {
    const statusParam = searchParams.get("status");
    const typeParam = searchParams.get("type");
    const artifactParam = searchParams.get("artifact");
    const queryParam = searchParams.get("query") ?? "";
    const idParam = searchParams.get("guid") ?? searchParams.get("id") ?? "";
    setFilters({
      statuses: statusParam ? [statusParam.toUpperCase()] : [],
      types: typeParam ? [typeParam] : [],
      artifacts: artifactParam ? [artifactParam] : [],
      dateFrom: "",
      dateTo: "",
      idQuery: idParam,
      searchQuery: queryParam,
    });
  }, [searchParams]);

  // Poll for RCA completion when rca_pending is true
  useEffect(() => {
    if (!rcaPending || !selected?.message_guid) return;
    const guid = selected.message_guid;
    rcaPollRef.current = setInterval(async () => {
      try {
        const d = await fetchMonitorMessageDetail(guid) as Record<string, unknown>;
        const ai = (d.ai_recommendation || {}) as Record<string, unknown>;
        if (ai.diagnosis || ai.proposed_fix) {
          setSelected((prev) => prev ? _applyDetail(prev, d) : prev);
          setRcaPending(false);
          clearInterval(rcaPollRef.current!);
          rcaPollRef.current = null;
        }
      } catch { /* keep polling */ }
    }, 4000);
    return () => { if (rcaPollRef.current) clearInterval(rcaPollRef.current); };
  }, [rcaPending, selected?.message_guid]);

  useEffect(() => {
    if (!highlightedGuid || messages.length === 0) return;
    const match = messages.find((message) => message.message_guid === highlightedGuid);
    if (!match || selected?.message_guid === highlightedGuid) return;
    void handleSelect(match);
  }, [handleSelect, highlightedGuid, messages, selected?.message_guid]);

  return (
    <div className={styles.page}>
      <div className={styles.pageHeader}>
        <div>
          <h1 className={styles.pageTitle}>Observability</h1>
          <p className={styles.pageSubtitle}>
            Filter operational failures faster, export the visible message set, and control live polling from the UI.
          </p>
        </div>

        <div className={styles.toolbarActions}>
          <span className={styles.updatedAt}>
            {dataUpdatedAt > 0
              ? `Last refresh ${formatLocalDateTime(new Date(dataUpdatedAt).toISOString())}`
              : "Waiting for message data"}
          </span>
          <button
            className={`${styles.controlBtn} ${autoRefresh ? styles.controlBtnActive : ""}`}
            onClick={() => setAutoRefresh((value) => !value)}
            title={autoRefresh ? "Automatic refresh is enabled for the message feed." : "Enable automatic refresh for the observability feed."}
          >
            {autoRefresh ? "Auto refresh on" : "Auto refresh off"}
          </button>
          <button className={styles.exportBtn} onClick={handleExportMessages} disabled={messages.length === 0} title="Download the currently visible observability messages as CSV.">
            Export CSV
          </button>
        </div>
      </div>

      {/* ── Summary cards ── */}
      <div className={styles.summaryRow}>
        {Object.entries(STATUS_CONFIG).map(([k, cfg]) => (
          <div
            key={k}
            className={`${styles.summaryCard} ${filters.statuses.includes(k) ? styles.summaryCardActive : ""}`}
            style={{ borderTop: `3px solid ${cfg.dot}` }}
            onClick={() => setFilters((f) => ({
              ...f,
              statuses: f.statuses.includes(k) ? f.statuses.filter((s) => s !== k) : [...f.statuses, k],
            }))}
            title={tooltipText(cfg.label, "Click to toggle this message status filter.", counts[k] ?? 0)}
          >
            <span className={styles.summaryCount} style={{ color: cfg.color }}>
              {counts[k] ?? 0}
            </span>
            <span className={styles.summaryLabel} style={{ color: cfg.color }}>{cfg.label}</span>
          </div>
        ))}
      </div>

      {/* ── Filters ── */}
      <div className={styles.filterBar}>
        <input
          className={styles.filterInput}
          placeholder="🔍  Search messages…"
          value={filters.searchQuery}
          onChange={(e) => setFilters((f) => ({ ...f, searchQuery: e.target.value }))}
          title="Search messages by iFlow name or title."
        />
        <input
          className={styles.filterInput}
          placeholder="🔑  Message ID / iFlow name…"
          value={filters.idQuery}
          onChange={(e) => setFilters((f) => ({ ...f, idQuery: e.target.value }))}
          title="Search by message GUID or iFlow name."
        />
        <select
          className={styles.filterSelect}
          value=""
          onChange={(e) => {
            const v = e.target.value;
            if (!v) return;
            toggleFilterValue("statuses", v);
            e.target.value = "";
          }}
          title="Add a message status filter to the current result set."
        >
          <option value="">Filter by Status…</option>
          {Object.entries(STATUS_CONFIG).map(([k, c]) => <option key={k} value={k}>{c.label}</option>)}
        </select>
        <select
          className={styles.filterSelect}
          value=""
          onChange={(e) => {
            const v = e.target.value;
            if (!v) return;
            toggleFilterValue("types", v);
            e.target.value = "";
          }}
          title="Add an error or message type filter."
        >
          <option value="">Filter by Type…</option>
          {availableTypes.map((type) => <option key={type} value={type}>{type}</option>)}
        </select>
        <select
          className={styles.filterSelect}
          value=""
          onChange={(e) => {
            const v = e.target.value;
            if (!v) return;
            toggleFilterValue("artifacts", v);
            e.target.value = "";
          }}
          title="Add an artifact or iFlow filter."
        >
          <option value="">Filter by Artifact…</option>
          {availableArtifacts.map((artifact) => <option key={artifact} value={artifact}>{artifact}</option>)}
        </select>
        <input
          className={styles.filterDate}
          type="date"
          value={filters.dateFrom}
          onChange={(e) => setFilters((f) => ({ ...f, dateFrom: e.target.value }))}
          title="Show only messages on or after this date."
        />
        <input
          className={styles.filterDate}
          type="date"
          value={filters.dateTo}
          onChange={(e) => setFilters((f) => ({ ...f, dateTo: e.target.value }))}
          title="Show only messages on or before this date."
        />
        <button
          className={styles.refreshBtn}
          onClick={() => refetch()}
          disabled={isFetching}
          title="Refresh the observability message list now."
        >
          {isFetching ? "⏳" : "🔄"} Refresh
        </button>
        <button className={styles.resetBtn} onClick={() => setFilters(INITIAL_FILTERS)} title="Clear all active filters and return to the default view.">✕ Reset</button>
        <span className={styles.filterMeta} title="Visible messages after filters compared with the full feed size.">{messages.length} visible / {allMessages.length} total</span>
      </div>

      {/* Active status filter chips */}
      {(filters.statuses.length > 0 || filters.types.length > 0 || filters.artifacts.length > 0) && (
        <div className={styles.chipRow}>
          {filters.statuses.map((s) => {
            const cfg = STATUS_CONFIG[s];
            return (
              <span key={s} className={styles.filterChip} style={{ background: cfg.bg, color: cfg.color, borderColor: cfg.dot }}>
                {cfg.label}
                <button onClick={() => removeFilterValue("statuses", s)} title={`Remove the ${cfg.label} status filter.`}>✕</button>
              </span>
            );
          })}
          {filters.types.map((type) => (
            <span key={type} className={styles.filterChip}>
              Type: {type}
              <button onClick={() => removeFilterValue("types", type)} title={`Remove the ${type} type filter.`}>✕</button>
            </span>
          ))}
          {filters.artifacts.map((artifact) => (
            <span key={artifact} className={styles.filterChip}>
              Artifact: {artifact}
              <button onClick={() => removeFilterValue("artifacts", artifact)} title={`Remove the ${artifact} artifact filter.`}>✕</button>
            </span>
          ))}
        </div>
      )}

      {/* ── Two-column layout ── */}
      <div className={styles.columns}>
        {/* Message list */}
        <div className={`${styles.listCol} ${selected ? styles.listColNarrow : ""}`}>
          {isLoading ? (
            <div className={styles.centered}>
              <div className={styles.spinner} />
              <span>Loading messages…</span>
            </div>
          ) : messages.length === 0 ? (
            <div className={styles.centered}>
              <span style={{ fontSize: "2.5rem" }}>📭</span>
              <span>No messages found</span>
            </div>
          ) : (
            <div className={styles.messageList}>
              {messages.map((msg, i) => {
                const cfg = STATUS_CONFIG[msg.status?.toUpperCase()] ?? STATUS_CONFIG.FAILED;
                const isSelected = selected?.message_guid === msg.message_guid;
                return (
                  <div
                    key={msg.message_guid || i}
                    className={`${styles.messageRow} ${isSelected ? styles.messageRowSelected : ""} ${msg.message_guid === highlightedGuid ? styles.messageRowFocused : ""}`}
                    style={{ borderLeft: `3px solid ${isSelected ? cfg.dot : "transparent"}` }}
                    onClick={() => handleSelect(msg)}
                    title={tooltipJoin("Message record.", msg.iflow_display || msg.title || "Unknown iFlow.", `Status ${msg.status}.`, msg.message_guid ? `GUID ${msg.message_guid}.` : "", msg.error_message || msg.errorMessage || "")}
                  >
                    <div className={styles.messageMain}>
                      <StatusPill status={msg.status} />
                      <span className={styles.messageName}>
                        {msg.iflow_display || msg.title || "Unknown"}
                      </span>
                    </div>
                    <div className={styles.messageMeta}>
                      <span className={styles.metaItem}>⏱ {msg.duration || "—"}</span>
                      <span className={styles.metaItem}>🕐 {msg.log_start || msg.updatedAt || "—"}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Detail panel */}
        {selected && (
          <div className={styles.detailPanel}>
            <div className={styles.detailHeader}>
              <div>
                <StatusPill status={selected.status} />
                <h3 className={styles.detailTitle}>
                  {selected.iflow_display || selected.title}
                </h3>
              </div>
              <button className={styles.closeBtn} onClick={() => setSelected(null)} title="Close the message detail panel and return to the full message list.">✕</button>
              
            </div>

            {detailLoading ? (
              <div className={styles.centered}>
                <div className={styles.spinner} />
              </div>
            ) : (
              <div className={styles.detailBody}>
                {/* Error */}
                {(selected.error_message || selected.errorMessage) && (
                  <section className={styles.detailSection}>
                    <div className={styles.sectionLabel}>🚨 Error</div>
                    <div className={styles.errorBox}>
                      <code className={styles.errorCode}>
                        {selected.error_message || selected.errorMessage}
                      </code>
                    </div>
                  </section>
                )}

                {/* AI Diagnosis */}
                {selected.diagnosis ? (
                  <section className={styles.detailSection}>
                    <div className={styles.sectionLabel}>🧠 AI Diagnosis</div>
                    <p className={styles.detailText}>{selected.diagnosis}</p>
                  </section>
                ) : rcaPending && (
                  <section className={styles.detailSection}>
                    <div className={styles.sectionLabel}>🧠 AI Diagnosis</div>
                    <div className={styles.centered} style={{ padding: "0.5rem 0" }}>
                      <div className={styles.spinner} style={{ width: "1rem", height: "1rem" }} />
                      <span style={{ marginLeft: "0.5rem", color: "#6b7280", fontSize: "0.8rem" }}>
                        Analysing error…
                      </span>
                    </div>
                  </section>
                )}

                {/* Recommendation */}
                {(selected.recommendation || selected.proposed_fix) && (
                  <section className={styles.detailSection}>
                    <div className={styles.sectionLabel}>💡 Recommendation</div>
                    <p className={styles.detailText}>{selected.recommendation || selected.proposed_fix}</p>
                    {(selected.can_generate_fix || selected.recommendation || selected.proposed_fix) && fixState === "idle" && (
                      <button className={styles.fixBtn} onClick={handleApplyFix} title="Ask the backend to apply the proposed fix for this message or incident.">
                        🔧 Apply Fix
                      </button>
                    )}
                    {fixState === "loading" && (
                      <button className={`${styles.fixBtn} ${styles.fixBtnLoading}`} disabled title="Submitting the fix request to the backend.">
                        ⏳ Submitting…
                      </button>
                    )}
                  </section>
                )}

                {/* Fix Status Panel */}
                {(fixState === "polling" || fixState === "success" || fixState === "pending_approval" || fixState === "error") && (
                  <section className={styles.detailSection}>
                    <div className={styles.sectionLabel}>
                      {fixState === "polling"          && "⚙️ Fix In Progress"}
                      {fixState === "success"          && (fixStatus?.status === "FIX_APPLIED_PENDING_VERIFICATION" ? "✅ Fix Applied — Pending Verification" : fixStatus?.status === "HUMAN_FIXED" ? "✅ Fix Applied (Human Approved)" : "✅ Fix Applied & Deployed")}
                      {fixState === "pending_approval" && "🕐 Awaiting Approval"}
                      {fixState === "error"            && "❌ Fix Failed"}
                    </div>

                    {/* Polling — live progress */}
                    {fixState === "polling" && (
                      <div className={styles.fixProgressBox}>
                        <div className={styles.fixProgressInner}>
                          <div className={styles.spinner} style={{ width: "1.2rem", height: "1.2rem" }} />
                          <span className={styles.fixProgressText}>
                            Applying fix to iFlow&nbsp;<strong>{fixStatus?.iflow_id || selected.iflow_display || "…"}</strong>
                            &nbsp;· poll {fixPollCount.current}
                          </span>
                        </div>
                        <div className={styles.fixProgressSteps}>
                          <span className={styles.fixStep}>📥 Fetching iFlow</span>
                          <span className={styles.fixStepArrow}>→</span>
                          <span className={styles.fixStep}>✏️ Patching</span>
                          <span className={styles.fixStepArrow}>→</span>
                          <span className={styles.fixStep}>🚀 Deploying</span>
                        </div>
                        {fixStatus && (
                          <div className={styles.fixPollHint}>
                            Current status: <strong>{fixStatus.status}</strong>
                          </div>
                        )}
                        <div className={styles.fixPollHint}>Checking every 3 s · timeout in {Math.max(0, 100 - fixPollCount.current) * 3}s</div>
                      </div>
                    )}

                    {/* Success */}
                    {fixState === "success" && (
                      <div className={styles.fixResultBox} style={{ borderColor: "#22c55e", background: "#f0fdf4" }}>
                        <div className={styles.fixResultHeader} style={{ color: "#16a34a" }}>
                          ✅ iFlow fix applied and redeployed successfully
                        </div>
                        <div className={styles.fixResultGrid}>
                          <div className={styles.fixResultRow}>
                            <span className={styles.fixResultLabel}>iFlow</span>
                            <span className={styles.fixResultValue}>{fixStatus?.iflow_id || selected.iflow_display || "—"}</span>
                          </div>
                          <div className={styles.fixResultRow}>
                            <span className={styles.fixResultLabel}>Outcome</span>
                            <span className={styles.fixResultValue} style={{ fontWeight: 600, color: "#16a34a" }}>
                              {fixStatus?.status === "AUTO_FIXED"   && "Auto Fixed ✓"}
                              {fixStatus?.status === "HUMAN_FIXED"  && "Human Approved & Fixed ✓"}
                              {fixStatus?.status === "FIX_APPLIED_PENDING_VERIFICATION" && "Applied — Pending Verification"}
                              {!fixStatus?.status && "Completed ✓"}
                            </span>
                          </div>
                          {fixStatus?.fix_summary && (
                            <div className={styles.fixResultRow}>
                              <span className={styles.fixResultLabel}>Summary</span>
                              <span className={styles.fixResultValue}>{fixStatus.fix_summary}</span>
                            </div>
                          )}
                          {(fixStatus?.root_cause || selected.diagnosis) && (
                            <div className={styles.fixResultRow}>
                              <span className={styles.fixResultLabel}>Root Cause</span>
                              <span className={styles.fixResultValue}>{fixStatus?.root_cause || selected.diagnosis}</span>
                            </div>
                          )}
                          {fixStatus?.rca_confidence != null && (
                            <div className={styles.fixResultRow}>
                              <span className={styles.fixResultLabel}>Confidence</span>
                              <span className={styles.fixResultValue}>{(Number(fixStatus.rca_confidence) * 100).toFixed(0)}%</span>
                            </div>
                          )}
                          {fixStatus?.verification_status && (
                            <div className={styles.fixResultRow}>
                              <span className={styles.fixResultLabel}>Verification</span>
                              <span className={styles.fixResultValue}>{fixStatus.verification_status}</span>
                            </div>
                          )}
                          {fixStatus?.resolved_at && (
                            <div className={styles.fixResultRow}>
                              <span className={styles.fixResultLabel}>Resolved At</span>
                              <span className={styles.fixResultValue}>{new Date(fixStatus.resolved_at).toLocaleString()}</span>
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Pending Approval */}
                    {fixState === "pending_approval" && (
                      <div className={styles.fixResultBox} style={{ borderColor: "#f59e0b", background: "#fffbeb" }}>
                        <div className={styles.fixResultHeader} style={{ color: "#d97706" }}>
                          🕐 Fix requires human approval before being applied
                        </div>
                        <div className={styles.fixResultGrid}>
                          <div className={styles.fixResultRow}>
                            <span className={styles.fixResultLabel}>iFlow</span>
                            <span className={styles.fixResultValue}>{fixStatus?.iflow_id || selected.iflow_display || "—"}</span>
                          </div>
                          {(fixStatus?.proposed_fix || selected.proposed_fix) && (
                            <div className={styles.fixResultRow}>
                              <span className={styles.fixResultLabel}>Proposed Fix</span>
                              <span className={styles.fixResultValue}>{fixStatus?.proposed_fix || selected.proposed_fix}</span>
                            </div>
                          )}
                        </div>
                        <div className={styles.fixPollHint} style={{ marginTop: "0.5rem" }}>
                          An approver must review and approve this fix from the Dashboard → Active Incidents.
                        </div>
                      </div>
                    )}

                    {/* Failure */}
                    {fixState === "error" && (
                      <div className={styles.fixResultBox} style={{ borderColor: "#ef4444", background: "#fef2f2" }}>
                        <div className={styles.fixResultHeader} style={{ color: "#dc2626" }}>
                          ❌ Fix attempt failed
                        </div>
                        <div className={styles.fixResultGrid}>
                          <div className={styles.fixResultRow}>
                            <span className={styles.fixResultLabel}>Reason</span>
                            <span className={styles.fixResultValue}>{fixError || fixStatus?.fix_summary || "Unknown error."}</span>
                          </div>
                          {fixStatus?.iflow_id && (
                            <div className={styles.fixResultRow}>
                              <span className={styles.fixResultLabel}>iFlow</span>
                              <span className={styles.fixResultValue}>{fixStatus.iflow_id}</span>
                            </div>
                          )}
                        </div>
                        <button
                          className={styles.fixBtn}
                          style={{ marginTop: "0.75rem" }}
                          onClick={() => { setFixState("idle"); setFixStatus(null); setFixError(""); }}
                          title="Reset the failed fix state so you can submit the fix request again."
                        >
                          🔄 Retry
                        </button>
                      </div>
                    )}
                  </section>
                )}

                {/* Confidence */}
                {(selected.confidence_display || selected.confidence) && (
                  <section className={styles.detailSection}>
                    <div className={styles.sectionLabel}>📊 Confidence</div>
                    <div className={styles.confidenceBar}>
                      <div
                        className={styles.confidenceFill}
                        style={{ width: `${parseFloat(String(selected.confidence_display || selected.confidence || "0")) * 100}%` }}
                      />
                    </div>
                    <span className={styles.confidenceLabel}>
                      {selected.confidence_display || selected.confidence}
                    </span>
                  </section>
                )}

                {/* Fix steps */}
                {selected.fixSteps && selected.fixSteps.length > 0 && (
                  <section className={styles.detailSection}>
                    <div className={styles.sectionLabel}>🔧 Fix Steps</div>
                    <ol className={styles.fixList}>
                      {selected.fixSteps.map((s, i) => (
                        <li key={i} className={styles.fixItem}>{s}</li>
                      ))}
                    </ol>
                  </section>
                )}

                {/* Properties */}
                <section className={styles.detailSection}>
                  <div className={styles.sectionLabel}>📋 Message Properties</div>
                  <div className={styles.propGrid}>
                    {[
                      ["Message ID",     selected.message_id     || selected.properties?.message?.message_id],
                      ["Correlation ID", selected.correlation_id || selected.properties?.message?.correlation_id],
                      ["Sender",         selected.sender         || selected.properties?.message?.sender],
                      ["Receiver",       selected.receiver       || selected.properties?.message?.receiver],
                      ["iFlow Name",     selected.iflow_name     || selected.iflow_display],
                      ["Status",         selected.status],
                      ["Duration",       selected.duration],
                    ].map(([l, v]) => v ? (
                      <div key={l} className={styles.propRow} title={tooltipJoin(`${l}.`, String(v))}>
                        <span className={styles.propLabel}>{l}</span>
                        <span className={styles.propValue}>{String(v)}</span>
                      </div>
                    ) : null)}
                  </div>
                </section>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  fetchAgentCatalog,
  fetchPipelineStatus,
  startPipeline,
  stopPipeline,
  type AgentCatalogEntry,
} from "../../services/api.ts";
import { tooltipJoin, tooltipProps, tooltipText } from "../../utils/tooltip-tools.ts";
import styles from "./agent-cards.module.css";

// ── Pipeline agent meta ───────────────────────────────────────────────────────
const PIPELINE_META: Record<string, { emoji: string; desc: string; gradient: string; accent: string }> = {
  observer:     { emoji:"👁️",  desc:"Subscribes to all AEM event topics; deduplicates and creates incidents.",   gradient:"linear-gradient(135deg,#0f172a 0%,#1e40af 100%)", accent:"#60a5fa" },
  classifier:   { emoji:"🏷️",  desc:"Applies error topic filter — classifies type, confidence and severity.",    gradient:"linear-gradient(135deg,#1e1b4b 0%,#7c3aed 100%)", accent:"#a78bfa" },
  rca:          { emoji:"🧠",  desc:"Causality queue — root cause analysis via SAP AI Core.",                     gradient:"linear-gradient(135deg,#064e3b 0%,#059669 100%)", accent:"#34d399" },
  fixer:        { emoji:"🔧",  desc:"Remediation — generates patch and assesses risk (LOW/MEDIUM/HIGH).",         gradient:"linear-gradient(135deg,#312e81 0%,#6d28d9 100%)", accent:"#c084fc" },
  orchestrator: { emoji:"🎯",  desc:"Policy routing — routes incidents by confidence threshold and error type.",  gradient:"linear-gradient(135deg,#134e4a 0%,#0f766e 100%)", accent:"#2dd4bf" },
};

const STATUS_LABEL: Record<string, string> = { online:"Online", busy:"Busy", offline:"Offline" };

export default function AgentCards() {
  const navigate  = useNavigate();
  const [search, setSearch]   = useState("");
  const [filter, setFilter]   = useState<"all"|"online"|"busy"|"offline">("all");
  const [hoveredId, setHoveredId] = useState<string|null>(null);
  const [toggling, setToggling]   = useState(false);

  const { data: pipelineData, refetch: refetchPipeline } = useQuery({
    queryKey: ["pipeline-status"],
    queryFn:  fetchPipelineStatus,
    refetchInterval: 5_000,
  });

  const { data: agentCatalogData, isLoading: catalogLoading } = useQuery({
    queryKey: ["agent-catalog"],
    queryFn: fetchAgentCatalog,
    refetchInterval: 30_000,
  });

  const pipelineRunning = pipelineData?.pipeline_running ?? false;
  const agentStatuses   = pipelineData?.agents ?? {};
  const agents: AgentCatalogEntry[] = agentCatalogData?.agents ?? [];

  async function handlePipelineToggle() {
    setToggling(true);
    try {
      pipelineRunning ? await stopPipeline() : await startPipeline();
      await refetchPipeline();
    } finally {
      setToggling(false);
    }
  }

  const visible = agents.filter((a) => {
    const matchSearch = a.name.toLowerCase().includes(search.toLowerCase()) ||
      a.description.toLowerCase().includes(search.toLowerCase());
    const matchFilter = filter === "all" || a.status === filter;
    return matchSearch && matchFilter;
  });

  const counts = {
    online:  agents.filter((a) => a.status === "online").length,
    busy:    agents.filter((a) => a.status === "busy").length,
    offline: agents.filter((a) => a.status === "offline").length,
  };
  const emptyMessage = catalogLoading
    ? "Loading live agent catalog…"
    : agents.length === 0
      ? "No backend agent catalog available."
      : "No agents match your search.";

  return (
    <div className={styles.page}>

      {/* ── Header ── */}
      <div className={styles.header}>
        <div>
          <h1 className={styles.pageTitle}>Agent Mesh</h1>
          <p className={styles.pageSubtitle}>
            {counts.online} online · {counts.busy} busy · {counts.offline} offline
          </p>
        </div>
        <div className={styles.headerActions}>
          <div className={styles.searchBox}>
            <span className={styles.searchIcon}>🔍</span>
            <input className={styles.searchInput} placeholder="Search agents…"
              value={search} onChange={e => setSearch(e.target.value)}
              title="Search the agent catalog by name or description." />
          </div>
          <div className={styles.filterTabs}>
            {(["all","online","busy","offline"] as const).map(f => (
              <button key={f}
                className={`${styles.filterTab} ${filter === f ? styles.filterTabActive : ""}`}
                onClick={() => setFilter(f)}
                title={tooltipText(`${STATUS_LABEL[f] ?? "All"} filter`, f === "all" ? "Show the full agent catalog." : `Show only ${STATUS_LABEL[f].toLowerCase()} agents.`, f === "all" ? agents.length : counts[f as keyof typeof counts])}>
                {f === "all" ? `All (${agents.length})` : `${STATUS_LABEL[f]} (${counts[f as keyof typeof counts]})`}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* ── Remediation Pipeline strip ── */}
      <div className={styles.pipelineStrip}>
        <div className={styles.pipelineStripLeft}>
          <span className={styles.pipelineStripTitle} title="Shows the current state of the autonomous remediation pipeline.">Auto-Remediation Pipeline</span>
          <span
            className={`${styles.pipelineBadge} ${pipelineRunning ? styles.pipelineBadgeOn : styles.pipelineBadgeOff}`}
            title={pipelineRunning ? "The pipeline is actively processing events and incidents." : "The pipeline is currently stopped and will not process new incidents."}
          >
            {pipelineRunning ? "● Running" : "○ Stopped"}
          </span>
          {pipelineData?.aem_connected && (
            <span className={styles.pipelineAem} title="Adobe Event Mesh connectivity is available for pipeline messaging.">AEM Connected</span>
          )}
        </div>
        <div className={styles.pipelineStripRight}>
          <button
            className={`${styles.pipelineToggleBtn} ${pipelineRunning ? styles.pipelineToggleBtnStop : styles.pipelineToggleBtnStart}`}
            onClick={handlePipelineToggle}
            disabled={toggling}
            title={pipelineRunning ? "Stop all remediation agents and pause new automated processing." : "Start the remediation pipeline and begin processing incoming incidents."}
          >
            {toggling ? "…" : pipelineRunning ? "Stop Pipeline" : "Start Pipeline"}
          </button>
          <button className={styles.pipelineDetailsBtn} onClick={() => navigate("/pipeline")} title="Open the detailed pipeline view with queues, trace, and knowledge search.">
            View Details →
          </button>
        </div>
      </div>

      {/* ── Pipeline agent cards ── */}
      <div className={styles.sectionLabel}>Remediation Agents</div>
      <div className={styles.grid}>
        {Object.entries(PIPELINE_META).map(([key, meta], i) => {
          const raw    = agentStatuses[key] ?? "unknown";
          const isRun  = raw === "running";
          return (
            <div key={key}
              className={`${styles.card} ${hoveredId === `p-${key}` ? styles.cardHovered : ""}`}
              style={{ animationDelay: `${i * 60}ms` }}
              onMouseEnter={() => setHoveredId(`p-${key}`)}
              onMouseLeave={() => setHoveredId(null)}
              title={tooltipJoin(`${key.charAt(0).toUpperCase() + key.slice(1)} Agent.`, meta.desc, isRun ? "Current state: running." : pipelineRunning ? "Current state: stopped." : "Current state: idle.")}
            >
              <div className={styles.cardBanner} style={{ borderLeft: `3px solid ${meta.accent}` }}>
                <span className={styles.cardEmoji}>{meta.emoji}</span>
                <div className={styles.cardHeaderRight}>
                  <span className={`${styles.statusDot} ${isRun ? styles["status-online"] : styles["status-offline"]}`} />
                  <span className={styles.statusText}>{isRun ? "Running" : pipelineRunning ? "Stopped" : "Idle"}</span>
                </div>
              </div>
              <div className={styles.cardBody}>
                <div className={styles.cardTitleRow}>
                  <h3 className={styles.cardTitle}>{key.charAt(0).toUpperCase() + key.slice(1)} Agent</h3>
                  <span className={styles.cardVersion}>pipeline</span>
                </div>
                <p className={styles.cardDesc}>{meta.desc}</p>
              </div>
              <div className={styles.cardFooter}>
                <button className={styles.launchBtn}
                  onClick={() => navigate("/pipeline")}
                  title={`Open the pipeline page filtered around the ${key} agent.`}>
                  Details →
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* ── MCP agent cards ── */}
      <div className={styles.sectionLabel}>MCP Agents</div>
      <div className={styles.grid}>
        {visible.map((agent, i) => (
          <div key={agent.id}
            className={`${styles.card} ${hoveredId === agent.id ? styles.cardHovered : ""}`}
            style={{ animationDelay: `${i * 60}ms` }}
            onMouseEnter={() => setHoveredId(agent.id)}
            onMouseLeave={() => setHoveredId(null)}
            title={tooltipJoin(`${agent.name}.`, agent.description, `Version ${agent.version}.`, `Current state: ${STATUS_LABEL[agent.status]}.`)}>
            <div className={styles.cardBanner} style={{ borderLeft: `3px solid ${agent.accent}` }}>
              <span className={styles.cardEmoji}>{agent.emoji}</span>
              <div className={styles.cardHeaderRight}>
                <span className={`${styles.statusDot} ${styles[`status-${agent.status}`]}`} />
                <span className={styles.statusText}>{STATUS_LABEL[agent.status]}</span>
              </div>
            </div>
            <div className={styles.cardBody}>
              <div className={styles.cardTitleRow}>
                <h3 className={styles.cardTitle}>{agent.name}</h3>
                <span className={styles.cardVersion}>v{agent.version}</span>
              </div>
              <p className={styles.cardDesc}>{agent.description}</p>
              <div className={styles.skillsRow}>
                {agent.skills.map(s => (
                  <span key={s} className={styles.skillTag} title={tooltipJoin("Agent capability.", s)}>{s}</span>
                ))}
              </div>
            </div>
            <div className={styles.cardFooter}>
              <button className={styles.launchBtn}
                onClick={() => navigate("/orchestrator")}
                disabled={agent.status === "offline"}
                title={agent.status === "offline" ? `${agent.name} is offline and cannot be launched right now.` : `Open the orchestrator chat to work with ${agent.name}.`}>
                {agent.status === "offline" ? "Offline" : "Launch →"}
              </button>
            </div>
          </div>
        ))}
        {visible.length === 0 && (
          <div className={styles.empty}><span>🤖</span><p>{emptyMessage}</p></div>
        )}
      </div>
    </div>
  );
}

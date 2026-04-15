import { useEffect, useRef, useState } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { EMPTY_USER, useAppStore } from "../../store/app-store.ts";
import { fetchCurrentUser, fetchAllHistory } from "../../services/api.ts";
import { tooltipJoin, tooltipProps } from "../../utils/tooltip-tools.ts";
import type { IUser, IHistoryEntry } from "../../types/index.ts";
import styles from "./shell-layout.module.css";

const NAV_ITEMS = [
  { key: "/dashboard",     label: "Dashboard",     emoji: "📊", description: "Open the KPI dashboard with charts, active incidents, and recent failures." },
  { key: "/operations",    label: "Operations",    emoji: "🛰️", description: "Open the operations center for live status, recommended actions, and quick links." },
  { key: "/agents",        label: "Agent Cards",   emoji: "🤖", description: "Browse the agent catalog and the remediation pipeline agent states." },
  { key: "/orchestrator",  label: "Orchestrator",  emoji: "💬", description: "Ask the orchestrator questions and attach files for guided analysis." },
  { key: "/test-suite",    label: "Test Suite",    emoji: "✅", description: "Review recent automated test runs, outcomes, and downloadable reports." },
  { key: "/observability", label: "Observability", emoji: "📡", description: "Inspect message-level failures, diagnosis, and remediation actions." },
  { key: "/pipeline",      label: "Pipeline",      emoji: "⚙️", description: "Monitor pipeline health, queue depth, and incident trace progression." },
  { key: "/migration",     label: "Migration",     emoji: "🛠️", description: "Upload files, configure conversion settings, and preview generated code." },
  { key: "/pipo",          label: "PIPO List",     emoji: "🔌", description: "Review PIPO connection issues, search results, and export the list." },
];

interface PaletteItem {
  id: string;
  emoji: string;
  label: string;
  subtitle: string;
  target: string;
  kind: "page" | "history";
  keywords: string;
}

interface ShellLayoutProps {
  children: React.ReactNode;
}

export default function ShellLayout({ children }: ShellLayoutProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, setUser, history, setHistory } = useAppStore();
  const [collapsed, setCollapsed] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(true);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState("");
  const [paletteIndex, setPaletteIndex] = useState(0);
  const paletteInputRef = useRef<HTMLInputElement>(null);

  const paletteItems: PaletteItem[] = [
    ...NAV_ITEMS.map((item) => ({
      id: `page-${item.key}`,
      emoji: item.emoji,
      label: item.label,
      subtitle: item.key,
      target: item.key,
      kind: "page" as const,
      keywords: `${item.label} ${item.key}`.toLowerCase(),
    })),
    ...history.slice(0, 10).map((entry) => ({
      id: `history-${entry.id}`,
      emoji: "🕑",
      label: entry.header || entry.id,
      subtitle: "Recent orchestrator conversation",
      target: `/orchestrator/${entry.id}`,
      kind: "history" as const,
      keywords: `${entry.header} ${entry.id} orchestrator history`.toLowerCase(),
    })),
  ];
  const normalizedPaletteQuery = paletteQuery.trim().toLowerCase();
  const filteredPaletteItems = paletteItems
    .filter((item) => !normalizedPaletteQuery || item.keywords.includes(normalizedPaletteQuery))
    .slice(0, 12);

  useEffect(() => {
    fetchCurrentUser()
      .then((data) => {
        const u = data as IUser;
        setUser(u.email ? u : EMPTY_USER);
      })
      .catch(() => setUser(EMPTY_USER));
  }, [setUser]);

  useEffect(() => {
    if (!user.email) {
      setHistory([]);
      return;
    }
    fetchAllHistory(user.email)
      .then((data) => setHistory((data.history || []) as IHistoryEntry[]))
      .catch(() => setHistory([]));
  }, [user.email, setHistory]);

  function isActive(key: string) {
    return location.pathname.startsWith(key);
  }

  function openPalette() {
    setPaletteOpen(true);
  }

  function closePalette() {
    setPaletteOpen(false);
    setPaletteQuery("");
    setPaletteIndex(0);
  }

  function handlePaletteSelect(item: PaletteItem) {
    navigate(item.target);
    closePalette();
  }

  useEffect(() => {
    if (!paletteOpen) return;
    setPaletteIndex(0);
    const focusTimer = window.setTimeout(() => paletteInputRef.current?.focus(), 0);
    return () => window.clearTimeout(focusTimer);
  }, [paletteOpen]);

  useEffect(() => {
    setPaletteIndex(0);
  }, [paletteQuery]);

  useEffect(() => {
    function handleWindowKeyDown(event: KeyboardEvent) {
      const isQuickSearch = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k";
      if (isQuickSearch) {
        event.preventDefault();
        setPaletteOpen(true);
        return;
      }
      if (!paletteOpen) return;

      if (event.key === "Escape") {
        event.preventDefault();
        closePalette();
        return;
      }

      if (event.key === "ArrowDown") {
        event.preventDefault();
        setPaletteIndex((current) => Math.min(current + 1, Math.max(filteredPaletteItems.length - 1, 0)));
        return;
      }

      if (event.key === "ArrowUp") {
        event.preventDefault();
        setPaletteIndex((current) => Math.max(current - 1, 0));
        return;
      }

      if (event.key === "Enter") {
        const item = filteredPaletteItems[paletteIndex];
        if (!item) return;
        event.preventDefault();
        handlePaletteSelect(item);
      }
    }

    window.addEventListener("keydown", handleWindowKeyDown);
    return () => window.removeEventListener("keydown", handleWindowKeyDown);
  }, [filteredPaletteItems, paletteIndex, paletteOpen]);

  const initials =
    (user.firstname?.[0] ?? user.displayName?.[0] ?? user.email?.[0] ?? "O")
    + (user.lastname?.[0] ?? user.email?.[1] ?? "U");
  const userLabel = user.displayName
    || [user.firstname, user.lastname].filter(Boolean).join(" ")
    || user.email
    || "User unavailable";

  return (
    <div className={styles.appShell}>
      {/* ── Top bar ── */}
      <header className={styles.topBar}>
        <button
          className={styles.menuBtn}
          onClick={() => setCollapsed((c) => !c)}
          aria-label="Toggle menu"
          title={collapsed ? "Expand the left navigation menu." : "Collapse the left navigation menu to create more space."}
        >
          <span className={styles.menuIcon}>
            <span />
            <span />
            <span />
          </span>
        </button>

        <span
          className={styles.logo}
          onClick={() => navigate("/operations")}
          style={{ cursor: "pointer" }}
          title="Open the Operations Center home page."
        >
          <span className={styles.logoMark}>O</span>
          {!collapsed && (
            <span className={styles.logoText}>
              <span className={styles.logoTitle}>Orbit</span>
              <span className={styles.logoSub}>Integration Suite</span>
            </span>
          )}
        </span>

        <button
          className={styles.quickActionBtn}
          onClick={openPalette}
          {...tooltipProps("Quick Actions", "Search pages and recent orchestrator history from anywhere in the app.", "Shortcut Ctrl+K")}
        >
          <span className={styles.quickActionLabel}>Quick Actions</span>
          <span className={styles.quickActionShortcut}>Ctrl+K</span>
        </button>

        <span className={styles.topBarSpacer} />

        <div className={styles.userPill} title={tooltipJoin("Signed in user.", userLabel)}>
          <div className={styles.userAvatar}>{initials}</div>
          {!collapsed && (
            <span className={styles.userName}>
              {[user.firstname, user.lastname].filter(Boolean).join(" ") || user.email || "User unavailable"}
            </span>
          )}
        </div>
      </header>

      <div className={styles.body}>
        {/* ── Sidebar ── */}
        <aside className={`${styles.sidebar} ${collapsed ? styles.sidebarCollapsed : ""}`}>
          {!collapsed && <div className={styles.navGroupLabel}>Navigation</div>}

          {NAV_ITEMS.map((item) => (
            <div
              key={item.key}
              className={`${styles.navItem} ${isActive(item.key) ? styles.navItemActive : ""}`}
              onClick={() => navigate(item.key)}
              title={collapsed ? item.label : item.description}
            >
              <span className={styles.navIcon}>{item.emoji}</span>
              <span className={styles.navText}>{item.label}</span>
            </div>
          ))}

          <hr className={styles.navDivider} />

          {/* History */}
          <div
            className={styles.navItem}
            onClick={() => !collapsed && setHistoryOpen((o) => !o)}
            title={collapsed ? "History" : "Expand or collapse recent orchestrator conversations."}
          >
            <span className={styles.navIcon}>🕑</span>
            <span className={styles.navText}>
              History {!collapsed && (historyOpen ? "▾" : "▸")}
            </span>
          </div>

          {historyOpen && !collapsed &&
            history.map((entry) => (
              <div
                key={entry.id}
                className={`${styles.navSubItem} ${
                  location.pathname === `/orchestrator/${entry.id}` ? styles.navSubItemActive : ""
                }`}
                onClick={() => navigate(`/orchestrator/${entry.id}`)}
                title={tooltipJoin("Recent orchestrator conversation.", entry.header || entry.id)}
              >
                <span className={styles.historyDot} />
                <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
                  {entry.header || entry.id}
                </span>
              </div>
            ))}
        </aside>

        {/* ── Main content ── */}
        <main className={styles.main}>{children}</main>
      </div>

      {paletteOpen && (
        <div className={styles.paletteOverlay} onClick={closePalette}>
          <div
            className={styles.paletteDialog}
            onClick={(event) => event.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="Quick actions"
          >
            <div className={styles.paletteHeader}>
              <input
                ref={paletteInputRef}
                className={styles.paletteInput}
                placeholder="Search pages and recent conversations"
                value={paletteQuery}
                onChange={(event) => setPaletteQuery(event.target.value)}
                title="Filter the quick action list by page name, route, or recent conversation title."
              />
              <button className={styles.paletteCloseBtn} onClick={closePalette} {...tooltipProps("Close quick actions", "Dismiss the command palette.", "Shortcut Esc")}>
                Esc
              </button>
            </div>

            <div className={styles.paletteHint}>
              Navigate across pages or jump back into recent orchestrator history.
            </div>

            <div className={styles.paletteList}>
              {filteredPaletteItems.length === 0 ? (
                <div className={styles.paletteEmpty}>No matches for your current search.</div>
              ) : (
                filteredPaletteItems.map((item, index) => (
                  <button
                    key={item.id}
                    className={`${styles.paletteItem} ${index === paletteIndex ? styles.paletteItemActive : ""}`}
                    onClick={() => handlePaletteSelect(item)}
                    onMouseEnter={() => setPaletteIndex(index)}
                    title={tooltipJoin(item.label, item.subtitle, item.kind === "page" ? "Navigate to this page." : "Open this recent conversation.")}
                  >
                    <span className={styles.paletteEmoji}>{item.emoji}</span>
                    <span className={styles.paletteTextBlock}>
                      <span className={styles.paletteLabel}>{item.label}</span>
                      <span className={styles.paletteSubtitle}>{item.subtitle}</span>
                    </span>
                    <span className={styles.paletteType}>{item.kind}</span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

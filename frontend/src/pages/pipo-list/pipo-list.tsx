import { useState, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { fetchPipoDetails } from "../../services/api.ts";
import type { IPipoDetail } from "../../types/index.ts";
import { downloadCsv, formatLocalDateTime } from "../../utils/data-tools.ts";
import { tooltipJoin, tooltipText } from "../../utils/tooltip-tools.ts";
import styles from "./pipo-list.module.css";

export default function PipoList() {
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState("name-asc");

  const { data, isLoading, isFetching, refetch, dataUpdatedAt } = useQuery({
    queryKey: ["pipo-details"],
    queryFn: fetchPipoDetails,
    staleTime: 60_000,
  });

  const allItems = (data || []) as IPipoDetail[];

  const items = useMemo(() => {
    const filtered = !search.trim()
      ? allItems
      : allItems.filter(
          (item) =>
            item.name?.toLowerCase().includes(search.toLowerCase()) ||
            item.issue?.toLowerCase().includes(search.toLowerCase())
        );

    const sorted = [...filtered];
    switch (sortBy) {
      case "name-desc":
        sorted.sort((left, right) => (right.name || "").localeCompare(left.name || ""));
        break;
      case "issue-asc":
        sorted.sort((left, right) => (left.issue || "").localeCompare(right.issue || ""));
        break;
      case "issue-desc":
        sorted.sort((left, right) => (right.issue || "").localeCompare(left.issue || ""));
        break;
      default:
        sorted.sort((left, right) => (left.name || "").localeCompare(right.name || ""));
    }

    return sorted;
  }, [allItems, search, sortBy]);

  const uniqueIssueCount = new Set(allItems.map((item) => item.issue).filter(Boolean)).size;

  function handleExport() {
    downloadCsv("pipo-connections.csv", items, [
      { header: "Name", value: (row) => row.name },
      { header: "Issue", value: (row) => row.issue },
    ]);
  }

  return (
    <div className={styles.page}>
      <div className={styles.pageHeader}>
        <div>
          <h1 className={styles.pageTitle}>PIPO Connections</h1>
          <p className={styles.pageMeta}>{items.length} connection{items.length !== 1 ? "s" : ""} visible</p>
        </div>
        <span className={styles.updatedAt} title="Latest successful refresh time for the PIPO details feed.">
          {dataUpdatedAt > 0
            ? `Last refresh ${formatLocalDateTime(new Date(dataUpdatedAt).toISOString())}`
            : "Waiting for connection data"}
        </span>
      </div>

      <div className={styles.summaryGrid}>
        <div className={styles.summaryCard} title={tooltipText("Total connections", "All PIPO connections returned from the backend.", allItems.length)}>
          <span className={styles.summaryValue}>{allItems.length}</span>
          <span className={styles.summaryLabel}>Total connections</span>
        </div>
        <div className={styles.summaryCard} title={tooltipText("Unique issues", "Distinct issue descriptions across all returned connections.", uniqueIssueCount)}>
          <span className={styles.summaryValue}>{uniqueIssueCount}</span>
          <span className={styles.summaryLabel}>Unique issues</span>
        </div>
        <div className={styles.summaryCard} title={tooltipText("Filtered results", "Connections visible after the current search and sort settings.", items.length)}>
          <span className={styles.summaryValue}>{items.length}</span>
          <span className={styles.summaryLabel}>Filtered results</span>
        </div>
      </div>

      <div className={styles.searchBar}>
        <input
          className={styles.searchInput}
          placeholder="🔍 Search by name or issue…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          title="Search PIPO connections by connection name or issue description."
        />
        <select
          className={styles.sortSelect}
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value)}
          title="Change the sort order for the current PIPO results."
        >
          <option value="name-asc">Name A-Z</option>
          <option value="name-desc">Name Z-A</option>
          <option value="issue-asc">Issue A-Z</option>
          <option value="issue-desc">Issue Z-A</option>
        </select>
        <button className={styles.secondaryBtn} onClick={() => refetch()} disabled={isFetching} title="Refresh the PIPO connection list now.">
          {isFetching ? "Refreshing..." : "Refresh"}
        </button>
        <button className={styles.primaryBtn} onClick={handleExport} disabled={items.length === 0} title="Download the currently visible PIPO connections as CSV.">
          Export CSV
        </button>
      </div>

      {isLoading ? (
        <div className={styles.centered}>
          <div className={styles.spinner} />
          <span>Loading connections…</span>
        </div>
      ) : (
        <div className={styles.tableWrapper}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th title="PIPO connection or integration object name.">Name</th>
                <th title="Issue currently associated with the connection.">Issue</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item, idx) => (
                <tr key={idx} title={tooltipJoin("PIPO connection.", item.name || "Unnamed connection.", item.issue || "No issue recorded.")}>
                  <td><strong>{item.name || "—"}</strong></td>
                  <td>{item.issue || "—"}</td>
                </tr>
              ))}
              {items.length === 0 && (
                <tr>
                  <td colSpan={2} className={styles.emptyCell}>
                    <div style={{ fontSize: "2rem" }}>🔌</div>
                    <div>{search ? "No results match your search." : "No PIPO details found."}</div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

import { useState } from "react";

import RecordImages from "./RecordImages";
import { formatHarvestDate, measurementLabel } from "../services/format";
import { isMetadataKey } from "../services/recordValidation";

const EVENT_COLUMNS = new Set(["location", "harvest", "date of harvest", "harvest_date"]);

function formatFieldValue(value) {
  if (isBlank(value)) return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

function measurementsOf(row) {
  return Object.entries(row.dynamic_data || {}).filter(([key]) => !isMetadataKey(key));
}

function isBlank(value) {
  return value === null || value === undefined || value === "";
}

// Shows genotype first, then the measurements filled in on the most rows.
function measurementColumns(rows, limit) {
  const counts = new Map();
  for (const row of rows) {
    for (const [key, value] of measurementsOf(row)) {
      if (EVENT_COLUMNS.has(key.toLowerCase())) continue;
      counts.set(key, (counts.get(key) ?? 0) + (isBlank(value) ? 0 : 1));
    }
  }
  const isGenotype = (key) => /^genotypes?$/i.test(key);
  return [...counts.keys()]
    .sort((a, b) => isGenotype(b) - isGenotype(a) || counts.get(b) - counts.get(a))
    .slice(0, limit)
    .sort((a, b) => isGenotype(b) - isGenotype(a) || a.localeCompare(b));
}

function sourceNote(row) {
  const source = row.dynamic_data?._source;
  if (!source?.sheet) return null;
  return `Imported from ${source.file ? `${source.file}, ` : ""}worksheet “${source.sheet}”${source.row ? `, row ${source.row}` : ""}.`;
}

export default function CropTable({
  rows,
  total,
  page,
  pageSize,
  totalPages,
  onPageChange,
  onEdit,
  onDelete,
  title = "Harvest records",
  showContext = true,
  filterable = false,
  loading = false,
  editingId = null,
  emptyMessage = "No records yet."
}) {
  const [expanded, setExpanded] = useState(() => new Set());
  const [query, setQuery] = useState("");
  const showActions = Boolean(onEdit || onDelete);
  const needle = query.trim().toLowerCase();
  const visibleRows = filterable && needle
    ? rows.filter((row) => String(row.plot_number ?? "").toLowerCase().includes(needle))
    : rows;
  const columns = measurementColumns(rows, showContext ? 7 : 4);
  const numericColumns = new Set(columns.filter((key) =>
    rows.every((row) => isBlank(row.dynamic_data?.[key]) || typeof row.dynamic_data[key] === "number")
  ));
  const columnCount = 2 + (showContext ? 2 : 0) + columns.length + (showActions ? 1 : 0);
  const count = total ?? rows.length;

  const toggle = (id) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  let countText = `${count} record${count === 1 ? "" : "s"}`;
  if (filterable && needle) countText = `${visibleRows.length} of ${rows.length} records`;

  const pagination = onPageChange && total > 0 ? (
    <div className="pagination">
      <p>
        Showing {rows.length > 0 ? (page - 1) * pageSize + 1 : 0}–
        {Math.min((page - 1) * pageSize + rows.length, total)} of {total}
      </p>
      <div className="pagination-controls">
        <button className="secondary small" onClick={() => onPageChange(page - 1)} disabled={page === 1} type="button">
          Previous
        </button>
        <span>
          Page {page} of {totalPages}
        </span>
        <button className="secondary small" onClick={() => onPageChange(page + 1)} disabled={page === totalPages} type="button">
          Next
        </button>
      </div>
    </div>
  ) : null;

  return (
    <section className="records" aria-labelledby="records-title">
      <header className="records-head">
        <div>
          <h2 id="records-title">{title}</h2>
          {!loading && count > 0 ? <p className="records-count">{countText}</p> : null}
        </div>
        {filterable && rows.length > 0 ? (
          <div className="records-search">
            <label htmlFor="records-search-input">Find plot</label>
            <input
              id="records-search-input"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              autoComplete="off"
              spellCheck={false}
            />
          </div>
        ) : null}
      </header>

      {pagination}

      {loading ? (
        <div className="records-placeholder" role="status">
          <span className="spinner" aria-hidden="true" />
          Loading records…
        </div>
      ) : rows.length === 0 ? (
        <div className="records-placeholder records-empty">
          <p>{emptyMessage}</p>
        </div>
      ) : visibleRows.length === 0 ? (
        <div className="records-placeholder records-empty">
          <p>No plots match “{query.trim()}”.</p>
        </div>
      ) : (
        <div className="table-scroll" role="region" aria-labelledby="records-title" tabIndex={0}>
          <table className="records-table">
            <thead>
              <tr>
                <th scope="col" className="cell-toggle"><span className="sr-only">Details</span></th>
                <th scope="col">Plot</th>
                {showContext ? (
                  <>
                    <th scope="col">Field</th>
                    <th scope="col">Harvest date</th>
                  </>
                ) : null}
                {columns.map((key) => (
                  <th key={key} scope="col" className={numericColumns.has(key) ? "cell-number" : undefined}>
                    {measurementLabel(key)}
                  </th>
                ))}
                {showActions ? <th scope="col" className="cell-actions"><span className="sr-only">Actions</span></th> : null}
              </tr>
            </thead>
            {visibleRows.map((row) => {
              const measurements = measurementsOf(row);
              const isOpen = expanded.has(row.id);
              const isEditing = editingId === row.id;
              const detailId = `record-details-${row.id}`;
              const note = sourceNote(row);
              return (
                <tbody key={row.id} className={`record-group${isOpen ? " is-open" : ""}${isEditing ? " is-editing" : ""}`}>
                  <tr>
                    <td className="cell-toggle">
                      <button
                        type="button"
                        className="disclosure"
                        aria-expanded={isOpen}
                        aria-controls={detailId}
                        aria-label={`Details for plot ${row.plot_number}`}
                        onClick={() => toggle(row.id)}
                      >
                        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
                          <path d="M6 3.5L10.5 8 6 12.5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      </button>
                    </td>
                    <td className="cell-plot">
                      {row.plot_number}
                      {isEditing ? <span className="tag tag-edit">Editing</span> : null}
                    </td>
                    {showContext ? (
                      <>
                        <td>{row.field_name}</td>
                        <td className="cell-nowrap">{formatHarvestDate(row.harvest_date)}</td>
                      </>
                    ) : null}
                    {columns.map((key) => {
                      const value = row.dynamic_data?.[key];
                      const classes = ["cell-measure"];
                      if (numericColumns.has(key)) classes.push("cell-number");
                      if (isBlank(value)) classes.push("is-blank");
                      return (
                        <td key={key} className={classes.join(" ")} data-label={measurementLabel(key)}>
                          <span>{formatFieldValue(value)}</span>
                        </td>
                      );
                    })}
                    {showActions ? (
                      <td className="cell-actions">
                        <div className="row-actions">
                          {onEdit ? (
                            <button type="button" className="secondary small" aria-label={`Edit plot ${row.plot_number}`} onClick={() => onEdit(row)}>
                              Edit
                            </button>
                          ) : null}
                          {onDelete ? (
                            <button type="button" className="danger-quiet small" aria-label={`Delete plot ${row.plot_number}`} onClick={() => onDelete(row)}>
                              Delete
                            </button>
                          ) : null}
                        </div>
                      </td>
                    ) : null}
                  </tr>
                  {isOpen ? (
                    <tr className="detail-row">
                      <td colSpan={columnCount} id={detailId}>
                        <div className="record-detail">
                          <div>
                            <h3>Measurements</h3>
                            {measurements.length ? (
                              <dl className="measure-grid">
                                {measurements.map(([key, value]) => (
                                  <div key={key}>
                                    <dt>{measurementLabel(key)}</dt>
                                    <dd>{formatFieldValue(value)}</dd>
                                  </div>
                                ))}
                              </dl>
                            ) : (
                              <p className="muted">No measurements recorded.</p>
                            )}
                            <p className="field-hint">Record #{row.id}, event #{row.harvest_event_id}</p>
                            {note ? <p className="field-hint">{note}</p> : null}
                          </div>
                          <div>
                            <h3>Photos</h3>
                            <RecordImages recordId={row.id} />
                          </div>
                        </div>
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              );
            })}
          </table>
        </div>
      )}

      {pagination}
    </section>
  );
}

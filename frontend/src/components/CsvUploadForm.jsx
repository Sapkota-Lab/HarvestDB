import { useRef, useState } from "react";

import { isMetadataKey } from "../services/recordValidation.js";

function formatSize(bytes) {
  if (!Number.isFinite(bytes)) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// Every measurement name found in the imported records, without repeats.
function importedMeasurements(records) {
  const names = records.flatMap((record) => Object.keys(record.dynamic_data ?? {}));
  return [...new Set(names)].filter((name) => !isMetadataKey(name));
}

export default function CsvUploadForm({ onPreview, onUpload, eventLabel = null }) {
  const [file, setFile] = useState(null);
  const [status, setStatusText] = useState(null);
  const [tone, setTone] = useState("info");
  const [isUploading, setIsUploading] = useState(false);
  const [worksheets, setWorksheets] = useState(null);
  const [sheetEventIds, setSheetEventIds] = useState({});
  const submitting = useRef(false);
  const setStatus = (message, nextTone = "info") => {
    setStatusText(message);
    setTone(nextTone);
  };
  const isXlsx = file?.name.toLowerCase().endsWith(".xlsx") ?? false;
  const isCsv = file?.name.toLowerCase().endsWith(".csv") ?? false;
  const buttonText = isUploading
    ? "Uploading…"
    : isXlsx
      ? worksheets === null ? "Review worksheets" : "Import worksheets"
      : "Upload file";

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!file || submitting.current) return;
    if (!/\.(csv|xlsx)$/i.test(file.name)) {
      setStatus("Choose a .csv or .xlsx file.", "error");
      return;
    }

    const form = event.currentTarget;
    submitting.current = true;
    setIsUploading(true);
    setStatus(
      worksheets === null && file.name.toLowerCase().endsWith(".xlsx")
        ? "Reading worksheets..."
        : "Uploading..."
    );
    try {
      if (worksheets === null && file.name.toLowerCase().endsWith(".xlsx")) {
        const names = await onPreview(file);
        setWorksheets(names);
        setSheetEventIds(Object.fromEntries(names.map((name) => [name, ""])));
        setStatus("Select an event ID for each worksheet, or choose Skip.");
        return;
      }

      let mappings = null;
      if (worksheets !== null) {
        mappings = {};
        for (const name of worksheets) {
          const value = sheetEventIds[name];
          if (value === "skip") {
            mappings[name] = null;
          } else if (/^[1-9]\d*$/.test(value || "")) {
            mappings[name] = Number(value);
          } else {
            setStatus(`Enter a valid harvest event ID or choose Skip for “${name}”.`, "error");
            return;
          }
        }
      }

      const result = await onUpload(file, mappings);
      const count = result.records.length;
      let message = `Imported ${count} record${count === 1 ? "" : "s"}.`;
      const measurements = importedMeasurements(result.records);
      if (measurements.length) {
        message += ` Measurements imported: ${measurements.join(", ")}.`;
      }
      if (result.imported_sheets.length) {
        const tabs = result.imported_sheets.map((sheet) =>
          `“${sheet.name}” (${sheet.record_count} record${sheet.record_count === 1 ? "" : "s"})`
        );
        message += ` Tabs imported: ${tabs.join(", ")}.`;
      }
      if (result.skipped_sheets.length) {
        message += ` Tabs not imported: ${result.skipped_sheets.map((name) => `“${name}”`).join(", ")}.`;
      }
      setStatus(message, "success");
      setFile(null);
      setWorksheets(null);
      setSheetEventIds({});
      form.reset();
    } catch (error) {
      setStatus(error.message, "error");
    } finally {
      submitting.current = false;
      setIsUploading(false);
    }
  };

  return (
    <form className="import-form" onSubmit={handleSubmit} aria-busy={isUploading} aria-labelledby="import-title">
      <h2 id="import-title">Import a spreadsheet</h2>
      <p className="field-hint">
        CSV files go into {eventLabel ? <strong>{eventLabel}</strong> : "the selected harvest event"}.
        Excel workbooks can send each worksheet to a different event.
      </p>

      <label className={`file-picker${file ? " has-file" : ""}${isUploading ? " is-busy" : ""}`}>
        <input
          className="sr-only"
          type="file"
          aria-label="CSV or Excel file"
          accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          disabled={isUploading}
          onChange={(event) => {
            setFile(event.target.files[0] ?? null);
            setStatus(null);
            setWorksheets(null);
            setSheetEventIds({});
          }}
        />
        <span className="file-picker-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="22" height="22" focusable="false">
            <path d="M6 3h8l5 5v13H6z M14 3v5h5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
            <path d="M9 13h7M9 16.5h7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        </span>
        <span className="file-picker-text">
          {file ? (
            <>
              <strong>{file.name}</strong>
              <span>{[isXlsx ? "Excel workbook" : isCsv ? "CSV file" : "Unsupported file", formatSize(file.size)].filter(Boolean).join(" · ")}</span>
            </>
          ) : (
            <>
              <strong>Choose a file</strong>
              <span>.csv or .xlsx</span>
            </>
          )}
        </span>
        <span className="file-picker-action" aria-hidden="true">{file ? "Change" : "Browse"}</span>
      </label>

      {worksheets?.length ? (
        <fieldset className="worksheet-map">
          <legend>Assign worksheets to harvest events</legend>
          <p className="field-hint">Event IDs appear after the date in the harvest event list, e.g. (#18).</p>
          <ul>
            {worksheets.map((name) => {
              const skipped = sheetEventIds[name] === "skip";
              return (
                <li key={name} className={`worksheet-row${skipped ? " is-skipped" : ""}`}>
                  <span className="worksheet-name" title={name}>{name}</span>
                  <input
                    type="number"
                    min="1"
                    inputMode="numeric"
                    placeholder="Event ID"
                    aria-label={`Harvest event ID for ${name}`}
                    value={skipped ? "" : sheetEventIds[name]}
                    disabled={isUploading || skipped}
                    onChange={(event) => {
                      setSheetEventIds((current) => ({ ...current, [name]: event.target.value }));
                    }}
                  />
                  <label className="check">
                    <input
                      type="checkbox"
                      aria-label={`Skip ${name}`}
                      checked={skipped}
                      disabled={isUploading}
                      onChange={(event) => {
                        setSheetEventIds((current) => ({
                          ...current,
                          [name]: event.target.checked ? "skip" : ""
                        }));
                      }}
                    />
                    Skip
                  </label>
                </li>
              );
            })}
          </ul>
        </fieldset>
      ) : null}

      <div className="form-actions">
        <button className="primary" type="submit" disabled={!file || isUploading}>
          {buttonText}
        </button>
      </div>
      {status ? <p className={tone === "error" ? "upload-status is-error" : tone === "success" ? "upload-status" : "upload-status is-info"} role="status">{status}</p> : null}

      <details className="format-guide">
        <summary>File format</summary>
        <dl>
          <div>
            <dt><code>plot_number</code></dt>
            <dd>Required. One row per plot.</dd>
          </div>
          <div>
            <dt>Other columns</dt>
            <dd>Each one is saved as a measurement, e.g. <code>weight</code> or <code>fruit_count</code>. Names can’t repeat or start with <code>_</code>.</dd>
          </div>
          <div>
            <dt>Missing values</dt>
            <dd>Leave the cell blank. <code>NaN</code> isn’t accepted.</dd>
          </div>
          <div>
            <dt><code>dynamic_data</code></dt>
            <dd>Optional. More measurements as a JSON object, e.g. <code>{'{"fruit_count": 14}'}</code>.</dd>
          </div>
          <div>
            <dt>Excel</dt>
            <dd>Put column names in the first row and replace formulas with values.</dd>
          </div>
        </dl>
      </details>
    </form>
  );
}

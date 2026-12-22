import { useRef, useState } from "react";

import { formatHarvestDate } from "../services/format.js";
import { isMetadataKey } from "../services/recordValidation.js";

function formatSize(bytes) {
  if (!Number.isFinite(bytes)) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function importedMeasurements(records) {
  const names = records.flatMap((record) => Object.keys(record.dynamic_data ?? {}));
  return [...new Set(names)].filter((name) => !isMetadataKey(name));
}

// If a worksheet has one location or date, it's filled in and used for every row.
function startingChoice(sheet) {
  return {
    skip: !sheet.plot_column,
    field_name: sheet.field_names.length === 1 ? sheet.field_names[0] : "",
    harvest_date: sheet.harvest_dates.length === 1 ? sheet.harvest_dates[0] : ""
  };
}

function rowCount(count) {
  return `${count} row${count === 1 ? "" : "s"}`;
}

function normalizeName(name) {
  return name.toLowerCase().replace(/\s+/g, "");
}

function worksheetHints(sheet, choice, fieldNames) {
  if (!sheet.plot_column) return ["No plot_number or SN column, so this can't be imported."];
  const hints = [];
  if (sheet.plot_column === "SN") hints.push("SN will be used as the plot number.");
  if (!choice.field_name && sheet.field_names.length > 1) {
    hints.push(`Leave the location blank to use each row's own: ${sheet.field_names.join(", ")}.`);
  }
  if (choice.field_name && sheet.rows_without_field) {
    hints.push(`${rowCount(sheet.rows_without_field)} with no location will use this one.`);
  }
  if (!choice.harvest_date && sheet.harvest_dates.length > 1) {
    hints.push(`Leave the date blank to use each row's own: ${sheet.harvest_dates.map((date) => formatHarvestDate(date)).join(", ")}.`);
  }
  if (choice.harvest_date && sheet.rows_without_date) {
    hints.push(`${rowCount(sheet.rows_without_date)} with no date will use this one.`);
  }
  const existing = new Set(fieldNames.map(normalizeName));
  const used = choice.field_name.trim() ? [choice.field_name.trim()] : sheet.field_names;
  const added = used.filter((name) => !existing.has(normalizeName(name)));
  if (added.length) hints.push(`New field: ${added.join(", ")}.`);
  return hints;
}

function missingPart(sheet, choice) {
  if (!choice.field_name.trim() && (sheet.rows_without_field || !sheet.field_names.length)) return "location";
  if (!choice.harvest_date && (sheet.rows_without_date || !sheet.harvest_dates.length)) return "date";
  return null;
}

export default function CsvUploadForm({ onPreview, onUpload, eventLabel = null, fieldNames = [] }) {
  const [file, setFile] = useState(null);
  const [status, setStatusText] = useState(null);
  const [tone, setTone] = useState("info");
  const [isUploading, setIsUploading] = useState(false);
  const [worksheets, setWorksheets] = useState(null);
  const [choices, setChoices] = useState({});
  const submitting = useRef(false);
  const updateChoice = (name, changes) => {
    setChoices((current) => ({ ...current, [name]: { ...current[name], ...changes } }));
  };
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
        const sheets = await onPreview(file);
        setChoices(Object.fromEntries(sheets.map((sheet) => [sheet.name, startingChoice(sheet)])));
        setWorksheets(sheets);
        if (sheets.some((sheet) => sheet.plot_column)) {
          setStatus("Check the location and date for each worksheet, then import.");
        } else {
          setStatus("None of these worksheets have a plot_number or SN column.", "error");
        }
        return;
      }

      let sheetEvents = null;
      if (worksheets !== null) {
        sheetEvents = {};
        for (const sheet of worksheets) {
          const choice = choices[sheet.name];
          if (choice.skip) {
            sheetEvents[sheet.name] = null;
            continue;
          }
          const missing = missingPart(sheet, choice);
          if (missing) {
            setStatus(`Enter a ${missing} for “${sheet.name}”, or skip it.`, "error");
            return;
          }
          sheetEvents[sheet.name] = {
            field_name: choice.field_name.trim() || null,
            harvest_date: choice.harvest_date || null
          };
        }
        if (Object.values(sheetEvents).every((event) => event === null)) {
          setStatus("Choose at least one worksheet to import.", "error");
          return;
        }
      }

      const result = await onUpload(file, sheetEvents);
      const count = result.records.length;
      let message = `Imported ${count} record${count === 1 ? "" : "s"}.`;
      if (result.created_events?.length) {
        const events = result.created_events.map((event) => `${event.field_name}, ${formatHarvestDate(event.harvest_date)}`);
        message += ` Events created: ${events.join("; ")}.`;
      }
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
      setChoices({});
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
        Excel workbooks use the location and date for each worksheet.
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
            setChoices({});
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
          <legend>Worksheets</legend>
          <p className="field-hint">Records go to the event with this location and date. If there isn't one, it will be created.</p>
          <label className="check">
            <input
              type="checkbox"
              checked={worksheets.every(({ name }) => choices[name].skip)}
              disabled={isUploading}
              onChange={(event) => {
                const { checked } = event.target;
                setChoices((current) => Object.fromEntries(worksheets.map((sheet) => [
                  sheet.name,
                  { ...current[sheet.name], skip: checked || !sheet.plot_column }
                ])));
              }}
            />
            Skip all
          </label>
          <ul>
            {worksheets.map((sheet) => {
              const { name } = sheet;
              const choice = choices[name];
              return (
                <li key={name} className={`worksheet-row${choice.skip ? " is-skipped" : ""}`}>
                  <div className="worksheet-head">
                    <span className="worksheet-name">{name}</span>
                    <label className="check">
                      <input
                        type="checkbox"
                        aria-label={`Skip ${name}`}
                        checked={choice.skip}
                        disabled={isUploading || !sheet.plot_column}
                        onChange={(event) => updateChoice(name, { skip: event.target.checked })}
                      />
                      Skip
                    </label>
                  </div>
                  {choice.skip ? null : (
                    <div className="worksheet-event">
                      <input
                        type="text"
                        list="upload-field-names"
                        maxLength={128}
                        placeholder="Location"
                        aria-label={`Location for ${name}`}
                        value={choice.field_name}
                        disabled={isUploading}
                        onChange={(event) => updateChoice(name, { field_name: event.target.value })}
                      />
                      <input
                        type="date"
                        aria-label={`Harvest date for ${name}`}
                        value={choice.harvest_date}
                        disabled={isUploading}
                        onChange={(event) => updateChoice(name, { harvest_date: event.target.value })}
                      />
                    </div>
                  )}
                  {choice.skip && sheet.plot_column ? null : (
                    <p className="field-hint">{worksheetHints(sheet, choice, fieldNames).join(" ")}</p>
                  )}
                </li>
              );
            })}
          </ul>
          <datalist id="upload-field-names">
            {fieldNames.map((name) => <option key={name} value={name} />)}
          </datalist>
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
            <dd>Required, one row per plot. <code>SN</code> is used if there is no <code>plot_number</code>.</dd>
          </div>
          <div>
            <dt>Other columns</dt>
            <dd>Each one is saved as a measurement, e.g. <code>weight</code> or <code>fruit_count</code>. Names can’t start with <code>_</code>.</dd>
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
            <dd>Put column names in the first row and include <code>Location</code> and <code>Date of harvest</code> to fill in the event.</dd>
          </div>
        </dl>
      </details>
    </form>
  );
}

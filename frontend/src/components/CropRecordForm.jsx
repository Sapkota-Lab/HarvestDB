import { useEffect, useRef, useState } from "react";

import {
  firstErrorField,
  measurementRow,
  measurementsFromData,
  metadataFromData,
  parseMeasurementValue,
  recordsForPlot,
  validateRecord
} from "../services/recordValidation";

function blankForm(names = []) {
  return {
    plot_number: "",
    measurements: names.length ? names.map((name) => measurementRow(name)) : [measurementRow()]
  };
}

function formFromRecord(record) {
  const measurements = measurementsFromData(record.dynamic_data);
  return {
    plot_number: record.plot_number ?? "",
    measurements: measurements.length ? measurements : [measurementRow()]
  };
}

function focusById(id) {
  if (typeof document !== "undefined") document.getElementById(id)?.focus();
}

function valueKind(row) {
  if (row.original && row.value === row.original.text) {
    const { value } = row.original;
    if (value === null || value === "") return null;
    if (Array.isArray(value)) return "list";
    if (typeof value === "object") return "group";
    if (typeof value === "boolean") return "yes/no";
    return typeof value === "number" ? "number" : "text";
  }
  const parsed = parseMeasurementValue(row.value);
  return parsed.kind === "blank" ? null : parsed.kind ?? null;
}

function importSummary(metadata) {
  const source = metadata._source;
  if (source?.sheet) {
    return `Imported from worksheet “${source.sheet}”${source.row ? `, row ${source.row}` : ""}.`;
  }
  return "This record carries import details.";
}

export default function CropRecordForm({ record, onSubmit, onCancelEdit, suggestedKeys = [], existingRecords = [], idPrefix = "record" }) {
  const [form, setForm] = useState(() => (record ? formFromRecord(record) : blankForm()));
  const [errors, setErrors] = useState({});
  const [status, setStatus] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [keepNames, setKeepNames] = useState(true);
  const submitting = useRef(false);
  const plotInput = useRef(null);
  const focusPlotAfterSave = useRef(false);
  const isEditing = Boolean(record);
  const metadata = metadataFromData(record?.dynamic_data);
  const hasMetadata = Object.keys(metadata).length > 0;
  const listId = `${idPrefix}-measurement-names`;

  useEffect(() => {
    setForm(record ? formFromRecord(record) : blankForm());
    setErrors({});
    setStatus(null);
    if (record) plotInput.current?.focus();
  }, [record]);

  // The input is disabled while saving, so wait for it to be enabled again.
  useEffect(() => {
    if (!isSubmitting && focusPlotAfterSave.current) {
      focusPlotAfterSave.current = false;
      plotInput.current?.focus();
    }
  }, [isSubmitting]);

  const clearStatus = () => setStatus(null);

  const updatePlot = (event) => {
    const { value } = event.target;
    setForm((prev) => ({ ...prev, plot_number: value }));
    setErrors((prev) => ({ ...prev, plot_number: undefined }));
    clearStatus();
  };

  const updateRow = (index, part, value) => {
    setForm((prev) => ({
      ...prev,
      measurements: prev.measurements.map((row, i) => (i === index ? { ...row, [part]: value } : row))
    }));
    setErrors((prev) => {
      if (!prev.measurements?.[index]?.[part]) return prev;
      const rows = { ...prev.measurements, [index]: { ...prev.measurements[index], [part]: undefined } };
      return { ...prev, measurements: rows };
    });
    clearStatus();
  };

  const addRow = () => {
    const index = form.measurements.length;
    setForm((prev) => ({ ...prev, measurements: [...prev.measurements, measurementRow()] }));
    setTimeout(() => focusById(`${idPrefix}-measurement-key-${index}`));
  };

  const removeRow = (index) => {
    setForm((prev) => {
      const rows = prev.measurements.filter((_, i) => i !== index);
      return { ...prev, measurements: rows.length ? rows : [measurementRow()] };
    });
    setErrors((prev) => ({ ...prev, measurements: undefined }));
    clearStatus();
    const target = index > 0
      ? `${idPrefix}-measurement-key-${index - 1}`
      : `${idPrefix}-add-measurement`;
    setTimeout(() => focusById(target));
  };

  const listedKeys = new Set(form.measurements.map((row) => row.key.trim().toLowerCase()).filter(Boolean));
  const missingSuggestions = suggestedKeys.filter((key) => !listedKeys.has(key.toLowerCase()));

  const addSuggested = () => {
    setForm((prev) => {
      const kept = prev.measurements.filter((row) => row.key.trim() || row.value.trim());
      return { ...prev, measurements: [...kept, ...missingSuggestions.map((key) => measurementRow(key))] };
    });
    clearStatus();
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (submitting.current) return;

    const { errors: nextErrors, payload } = validateRecord({ ...form, metadata });
    setErrors(nextErrors);
    setStatus(null);
    if (!payload) {
      event.currentTarget.elements.namedItem(firstErrorField(nextErrors))?.focus();
      return;
    }

    submitting.current = true;
    setIsSubmitting(true);
    try {
      await onSubmit(payload);
      const names = !isEditing && keepNames
        ? form.measurements.map((row) => row.key.trim()).filter(Boolean)
        : [];
      setForm(blankForm(names));
      setStatus({
        type: "success",
        message: isEditing ? "Record updated." : `Plot ${payload.plot_number} saved.`
      });
      focusPlotAfterSave.current = true;
    } catch (error) {
      setStatus({
        type: "error",
        message: error instanceof TypeError
          ? "Could not reach the server. Check your connection and try again."
          : error?.message || "Record submission failed. Please try again."
      });
    } finally {
      submitting.current = false;
      setIsSubmitting(false);
    }
  };

  const rowErrors = errors.measurements || {};
  // While saving, the refreshed list already contains this record.
  const duplicates = isSubmitting ? [] : recordsForPlot(existingRecords, form.plot_number, record?.id);
  const plotHints = [
    errors.plot_number ? `${idPrefix}-plot-number-error` : null,
    duplicates.length ? `${idPrefix}-plot-number-duplicate` : null
  ].filter(Boolean).join(" ");

  return (
    <form
      className={`entry-form${isEditing ? " is-editing" : ""}`}
      onSubmit={handleSubmit}
      noValidate
      aria-busy={isSubmitting}
      aria-labelledby={`${idPrefix}-form-title`}
    >
      <h2 id={`${idPrefix}-form-title`}>
        {isEditing ? `Edit record #${record.id}` : "New record"}
      </h2>

      <div className="form-field">
        <label htmlFor={`${idPrefix}-plot-number`}>Plot number</label>
        <input
          id={`${idPrefix}-plot-number`}
          ref={plotInput}
          className="input-plot"
          name="plot_number"
          value={form.plot_number}
          onChange={updatePlot}
          required
          autoComplete="off"
          spellCheck={false}
          disabled={isSubmitting}
          aria-invalid={Boolean(errors.plot_number)}
          aria-describedby={plotHints || undefined}
        />
        {errors.plot_number && (
          <span id={`${idPrefix}-plot-number-error`} className="field-error">{errors.plot_number}</span>
        )}
        <div aria-live="polite">
          {duplicates.length ? (
            <p id={`${idPrefix}-plot-number-duplicate`} className="field-warning">
              {`Plot ${duplicates[0].plot_number} already has ${duplicates.length === 1 ? "a record" : `${duplicates.length} records`} in this harvest event (${duplicates.slice(0, 3).map((item) => `#${item.id}`).join(", ")}${duplicates.length > 3 ? ", …" : ""}). You can still save.`}
            </p>
          ) : null}
        </div>
      </div>

      <fieldset className="measurements" aria-describedby={`${idPrefix}-measurements-hint`}>
        <legend>Measurements</legend>
        <p id={`${idPrefix}-measurements-hint`} className="field-hint">
          Numbers are stored as numbers, everything else as text. A blank value is saved as empty.
        </p>

        <div className="measure-head" aria-hidden="true">
          <span>Name</span>
          <span>Value</span>
        </div>

        <ol className="measure-list">
          {form.measurements.map((row, index) => {
            const rowError = rowErrors[index] || {};
            const keyId = `${idPrefix}-measurement-key-${index}`;
            const valueId = `${idPrefix}-measurement-value-${index}`;
            const errorId = `${idPrefix}-measurement-error-${index}`;
            const kind = valueKind(row);
            const label = row.key.trim() || `measurement ${index + 1}`;
            const hasError = Boolean(rowError.key || rowError.value);
            return (
              <li key={row.id} className="measure-row">
                <label className="sr-only" htmlFor={keyId}>Measurement {index + 1} name</label>
                <input
                  id={keyId}
                  name={`measurement_key_${index}`}
                  value={row.key}
                  list={suggestedKeys.length ? listId : undefined}
                  placeholder="e.g. fruit_count"
                  autoComplete="off"
                  spellCheck={false}
                  disabled={isSubmitting}
                  onChange={(event) => updateRow(index, "key", event.target.value)}
                  aria-invalid={Boolean(rowError.key)}
                  aria-describedby={rowError.key ? errorId : undefined}
                />
                <label className="sr-only" htmlFor={valueId}>Measurement {index + 1} value</label>
                <div className="measure-value">
                  <input
                    id={valueId}
                    name={`measurement_value_${index}`}
                    value={row.value}
                    autoComplete="off"
                    disabled={isSubmitting}
                    onChange={(event) => updateRow(index, "value", event.target.value)}
                    aria-invalid={Boolean(rowError.value)}
                    aria-describedby={rowError.value ? errorId : undefined}
                  />
                  {kind ? <span className="measure-kind" aria-hidden="true">{kind}</span> : null}
                </div>
                <button
                  type="button"
                  className="icon-button"
                  onClick={() => removeRow(index)}
                  disabled={isSubmitting}
                  aria-label={`Remove ${label}`}
                  title="Remove"
                >
                  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
                    <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                  </svg>
                </button>
                {hasError ? (
                  <span id={errorId} className="field-error measure-error">{rowError.key || rowError.value}</span>
                ) : null}
              </li>
            );
          })}
        </ol>

        {suggestedKeys.length ? (
          <datalist id={listId}>
            {suggestedKeys.map((key) => <option key={key} value={key} />)}
          </datalist>
        ) : null}

        <div className="measure-tools">
          <button
            id={`${idPrefix}-add-measurement`}
            type="button"
            className="button-quiet"
            onClick={addRow}
            disabled={isSubmitting}
          >
            Add measurement
          </button>
          {missingSuggestions.length ? (
            <button type="button" className="button-quiet" onClick={addSuggested} disabled={isSubmitting}>
              {`Add names used in this event (${missingSuggestions.length})`}
            </button>
          ) : null}
        </div>
      </fieldset>

      {hasMetadata ? (
        <p className="field-hint import-note">{importSummary(metadata)} Those details are kept when you save.</p>
      ) : null}

      {!isEditing ? (
        <label className="check">
          <input
            type="checkbox"
            name="keep_names"
            checked={keepNames}
            onChange={(event) => setKeepNames(event.target.checked)}
            disabled={isSubmitting}
          />
          Keep measurement names for the next plot
        </label>
      ) : null}

      <div className="form-actions">
        <button className="primary" type="submit" disabled={isSubmitting}>
          {isSubmitting ? "Saving…" : isEditing ? "Update record" : "Save record"}
        </button>
        {isEditing && (
          <button type="button" className="secondary" onClick={onCancelEdit} disabled={isSubmitting}>
            Cancel edit
          </button>
        )}
      </div>

      {status && (
        <p
          className={status.type === "error" ? "notice notice-error" : "notice notice-success"}
          role={status.type === "error" ? "alert" : "status"}
        >
          {status.message}
        </p>
      )}
    </form>
  );
}

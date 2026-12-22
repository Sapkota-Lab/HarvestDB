// Measurements are edited as name/value rows and stored as the record's
// dynamic_data object. Keys starting with "_" (such as the workbook importer's
// "_source" provenance) are system metadata: they are kept but never edited here.

const NUMBER = /^-?(0|[1-9]\d*)(\.\d+)?([eE][-+]?\d+)?$/;

export function isMetadataKey(key) {
  return key.startsWith("_");
}

export function formatMeasurementValue(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

// Reads typed text as the value it most likely means. Codes with leading zeros
// ("007") stay text so they are not silently turned into numbers.
export function parseMeasurementValue(text) {
  const trimmed = text.trim();
  if (trimmed === "") return { value: null, kind: "blank" };
  if (NUMBER.test(trimmed)) {
    const value = Number(trimmed);
    // Too large to store exactly (long barcodes, 1e999): keep what was typed.
    const exact = Number.isFinite(value) && (!Number.isInteger(value) || Number.isSafeInteger(value));
    return exact ? { value, kind: "number" } : { value: trimmed, kind: "text" };
  }
  if (trimmed === "true" || trimmed === "false") return { value: trimmed === "true", kind: "yes/no" };
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    try {
      const value = JSON.parse(trimmed);
      return { value, kind: Array.isArray(value) ? "list" : "group" };
    } catch {
      return { error: "Lists and groups must be valid JSON, such as [1, 2]." };
    }
  }
  return { value: trimmed, kind: "text" };
}

let nextRowId = 0;

export function measurementRow(key = "", value) {
  nextRowId += 1;
  const row = { id: `m${nextRowId}`, key, value: formatMeasurementValue(value) };
  if (value !== undefined) {
    // Remember the stored value so an untouched row saves exactly as it was,
    // even when its text would read back differently (e.g. the string "12").
    row.original = { text: row.value, value };
  }
  return row;
}

export function measurementsFromData(data) {
  return Object.entries(data ?? {})
    .filter(([key]) => !isMetadataKey(key))
    .map(([key, value]) => measurementRow(key, value));
}

export function metadataFromData(data) {
  return Object.fromEntries(Object.entries(data ?? {}).filter(([key]) => isMetadataKey(key)));
}

export function validateRecord({ plot_number, measurements = [], metadata = {} }) {
  const errors = {};
  const plotNumber = plot_number.trim();

  if (!plotNumber) {
    errors.plot_number = "Enter a plot number.";
  } else if (Array.from(plotNumber).length > 64) {
    errors.plot_number = "Plot number must be 64 characters or fewer.";
  }

  const dynamicData = { ...metadata };
  const seen = new Set();
  const rowErrors = {};

  measurements.forEach((row, index) => {
    const key = row.key.trim();
    const hasValue = row.value.trim() !== "";
    if (!key && !hasValue) return;

    const rowError = {};
    if (!key) {
      rowError.key = "Name this measurement.";
    } else if (isMetadataKey(key)) {
      rowError.key = "Names starting with _ are reserved for import details.";
    } else if (seen.has(key)) {
      rowError.key = `“${key}” is already listed above.`;
    } else {
      seen.add(key);
    }

    let value;
    if (row.original && row.value === row.original.text) {
      value = row.original.value;
    } else {
      const parsed = parseMeasurementValue(row.value);
      if (parsed.error) rowError.value = parsed.error;
      value = parsed.value;
    }

    if (Object.keys(rowError).length) {
      rowErrors[index] = rowError;
    } else {
      dynamicData[key] = value;
    }
  });

  if (Object.keys(rowErrors).length) errors.measurements = rowErrors;

  return {
    errors,
    payload: Object.keys(errors).length === 0
      ? { plot_number: plotNumber, dynamic_data: dynamicData }
      : null
  };
}

// Records other than the one being edited that already use this plot number.
// Case is ignored because "a-12" and "A-12" are almost always the same plot.
export function recordsForPlot(records, plotNumber, editingId = null) {
  const plot = plotNumber.trim().toLowerCase();
  if (!plot) return [];
  return records.filter((record) =>
    record.id !== editingId && String(record.plot_number ?? "").trim().toLowerCase() === plot
  );
}

// The name of the first input with an error, in reading order.
export function firstErrorField(errors) {
  if (errors.plot_number) return "plot_number";
  const rows = errors.measurements;
  if (!rows) return null;
  const index = Math.min(...Object.keys(rows).map(Number));
  return rows[index].key ? `measurement_key_${index}` : `measurement_value_${index}`;
}

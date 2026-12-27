import assert from "node:assert/strict";
import test from "node:test";

import {
  firstErrorField,
  measurementRow,
  measurementsFromData,
  metadataFromData,
  validateRecord
} from "../src/services/recordValidation.js";

test("requires a plot number, including when only whitespace is entered", () => {
  for (const plot_number of ["", "  ", "\t\n"]) {
    const result = validateRecord({ plot_number });
    assert.ok(result.errors.plot_number);
    assert.equal(result.payload, null);
  }
});

test("trims plot numbers and respects the backend's 64-character limit", () => {
  for (const character of ["A", "🌱"]) {
    const plot_number = character.repeat(64);
    const valid = validateRecord({ plot_number: ` ${plot_number} ` });
    assert.deepEqual(valid.errors, {});
    assert.equal(valid.payload.plot_number, plot_number);
    const invalid = validateRecord({ plot_number: plot_number + character });
    assert.ok(invalid.errors.plot_number);
    assert.equal(invalid.payload, null);
  }
});

function rows(...pairs) {
  return pairs.map(([key, value]) => ({ ...measurementRow(key), value }));
}

function save(...pairs) {
  return validateRecord({ plot_number: "P-1", measurements: rows(...pairs) });
}

test("reads typed values as numbers, text, booleans, lists, or empty", () => {
  const { errors, payload } = save(
    ["weight", " 12.5 "], ["count", "0"], ["loss", "-3"], ["note", " ripe "], ["blank", ""],
    ["ripe", "true"], ["sizes", "[1, 2]"], ["", ""]
  );
  assert.deepEqual(errors, {});
  assert.deepEqual(payload.dynamic_data, {
    weight: 12.5, count: 0, loss: -3, note: "ripe", blank: null, ripe: true, sizes: [1, 2]
  });
});

test("keeps codes and numbers too large to store exactly as text", () => {
  for (const code of ["007", "12345678901234567890", "1e999", "+5"]) {
    assert.strictEqual(save(["code", code]).payload.dynamic_data.code, code);
  }
});

test("accepts a record without measurements", () => {
  assert.deepEqual(save().payload, { plot_number: "P-1", dynamic_data: {} });
  assert.deepEqual(save(["", " "]).payload, { plot_number: "P-1", dynamic_data: {} });
});

test("reports unnamed, duplicate, reserved, and malformed measurements by row", () => {
  const { errors, payload } = save(["weight", "1"], ["", "2"], ["weight", "3"], ["_source", "x"], ["sizes", "[1,"]);
  assert.equal(payload, null);
  assert.deepEqual(Object.keys(errors.measurements), ["1", "2", "3", "4"]);
  assert.ok(errors.measurements[4].value);
  assert.equal(firstErrorField(errors), "measurement_key_1");
  assert.equal(firstErrorField(save(["sizes", "{"]).errors), "measurement_value_0");
});

test("editing a record leaves untouched values and import details exactly as stored", () => {
  const stored = {
    weight: 12.5, code: "12", note: " spaced ", empty: "", optional: null, ripe: false,
    Weight: 1, sizes: [1, 2], _source: { sheet: "First", row: 4 }
  };
  const { payload } = validateRecord({
    plot_number: "P-1",
    measurements: measurementsFromData(stored),
    metadata: metadataFromData(stored)
  });
  assert.deepEqual(payload.dynamic_data, stored);
  assert.equal(measurementsFromData(stored).some((row) => row.key === "_source"), false);
});

test("reports plot and measurement errors together", () => {
  const { errors, payload } = validateRecord({ plot_number: " ", measurements: rows(["", "2"]) });
  assert.deepEqual(Object.keys(errors), ["plot_number", "measurements"]);
  assert.equal(firstErrorField(errors), "plot_number");
  assert.equal(payload, null);
});

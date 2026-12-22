import assert from "node:assert/strict";
import { createServer as createHttpServer } from "node:http";
import { after, before, test } from "node:test";
import React from "react";
import { act, create } from "react-test-renderer";
import { createServer } from "vite";

import "./browserGlobals.js";

let server;
let CsvUploadForm;
let listHarvestUploadWorksheets;
let uploadHarvestRecordsCsv;

before(async () => {
  server = await createServer({
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, hmr: { server: createHttpServer() } }
  });
  CsvUploadForm = (await server.ssrLoadModule("/src/components/CsvUploadForm.jsx")).default;
  const api = await server.ssrLoadModule("/src/services/api.js");
  listHarvestUploadWorksheets = api.listHarvestUploadWorksheets;
  uploadHarvestRecordsCsv = api.uploadHarvestRecordsCsv;
});

after(async () => { await server?.close(); });

function worksheet(name, details = {}) {
  return {
    name, plot_column: "plot_number", field_names: [], harvest_dates: [],
    rows_without_field: 0, rows_without_date: 0, ...details
  };
}

function setEvent(view, name, location, date) {
  act(() => view.root.findByProps({ "aria-label": `Location for ${name}` }).props.onChange({ target: { value: location } }));
  act(() => view.root.findByProps({ "aria-label": `Harvest date for ${name}` }).props.onChange({ target: { value: date } }));
}

async function render(t, onUpload, onPreview = async () => [worksheet("First harvest")]) {
  let view;
  await act(async () => { view = create(React.createElement(CsvUploadForm, { onPreview, onUpload })); });
  t.after(() => act(() => view.unmount()));
  return view;
}

function choose(view, file) {
  act(() => view.root.findByProps({ type: "file" }).props.onChange({ target: { files: [file] } }));
}

function submit(view, reset = () => {}) {
  return view.root.findByType("form").props.onSubmit({ preventDefault() {}, currentTarget: { reset } });
}

async function importXlsx(view, sheetNames = ["First harvest"], reset) {
  await act(async () => { await submit(view); });
  for (const name of sheetNames) setEvent(view, name, "South Farm", "2026-07-13");
  await act(async () => { await submit(view, reset); });
}

function uploadResult(records = [], importedSheets = [], skippedSheets = []) {
  return { records, imported_sheets: importedSheets, skipped_sheets: skippedSheets };
}

test("the file picker accepts CSV and XLSX", async (t) => {
  const view = await render(t, async () => uploadResult());
  const input = view.root.findByProps({ type: "file" });
  assert.ok(input.props.accept.includes(".csv"));
  assert.ok(input.props.accept.includes(".xlsx"));
  assert.equal(view.root.findByProps({ type: "submit" }).props.disabled, true);
});

test("both supported file types reach the upload callback and reset after success", async (t) => {
  for (const filename of ["records.csv", "records.XLSX"]) {
    const file = new File(["test content"], filename);
    let uploaded;
    let resets = 0;
    const view = await render(t, async (value) => { uploaded = value; return uploadResult([{ id: 1 }]); });
    choose(view, file);
    if (filename.endsWith(".XLSX")) {
      await importXlsx(view, ["First harvest"], () => { resets++; });
    } else {
      await act(async () => { await submit(view, () => { resets++; }); });
    }
    assert.equal(uploaded, file);
    assert.equal(resets, 1);
    assert.equal(view.root.findByProps({ role: "status" }).children[0], "Imported 1 record.");
    assert.equal(view.root.findByProps({ type: "submit" }).props.disabled, true);
  }
});

test("unsupported files are rejected before uploading", async (t) => {
  let calls = 0;
  const view = await render(t, async () => { calls++; return uploadResult(); });
  choose(view, new File(["test"], "records.xls"));
  await act(async () => { await submit(view); });
  assert.equal(calls, 0);
  assert.equal(view.root.findByProps({ role: "status" }).children[0], "Choose a .csv or .xlsx file.");
});

test("XLSX uploads require a location and date or skip for every worksheet", async (t) => {
  let uploadedEvents;
  const view = await render(
    t,
    async (_file, events) => {
      uploadedEvents = events;
      return uploadResult([{ id: 1 }], [{ name: "First harvest", record_count: 1 }], ["Notes"]);
    },
    async () => [worksheet("First harvest"), worksheet("Notes")]
  );
  choose(view, new File(["test"], "records.xlsx"));
  await act(async () => { await submit(view); });
  await act(async () => { await submit(view); });
  assert.equal(uploadedEvents, undefined);
  assert.equal(view.root.findByProps({ role: "status" }).children[0], "Enter a location for “First harvest”, or skip it.");

  setEvent(view, "First harvest", " South Farm ", "2026-07-13");
  act(() => view.root.findByProps({ "aria-label": "Skip Notes" }).props.onChange({ target: { checked: true } }));
  await act(async () => { await submit(view); });
  assert.deepEqual(uploadedEvents, {
    "First harvest": { field_name: "South Farm", harvest_date: "2026-07-13" }, Notes: null
  });
});

test("uploads block duplicate submissions and retain failed files for retry", async (t) => {
  let reject;
  let calls = 0;
  let fail = true;
  const pending = new Promise((_resolve, failUpload) => { reject = failUpload; });
  const view = await render(t, async () => { calls++; return fail ? pending : uploadResult([{ id: 1 }]); });
  choose(view, new File(["test"], "records.xlsx"));
  await act(async () => { await submit(view); });
  setEvent(view, "First harvest", "South Farm", "2026-07-13");
  let uploading;
  act(() => { uploading = submit(view); });
  assert.equal(view.root.findByProps({ type: "file" }).props.disabled, true);
  assert.equal(view.root.findByProps({ type: "submit" }).props.disabled, true);
  await act(async () => { await submit(view); });
  assert.equal(calls, 1);
  await act(async () => { reject(new Error("Workbook could not be read")); await uploading; });
  assert.equal(view.root.findByProps({ role: "status" }).children[0], "Workbook could not be read");
  assert.equal(view.root.findByProps({ type: "submit" }).props.disabled, false);
  fail = false;
  await act(async () => { await submit(view); });
  assert.equal(calls, 2);
  assert.equal(view.root.findByProps({ role: "status" }).children[0], "Imported 1 record.");
});

test("the API sends both file types as multipart data to the selected harvest", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  for (const filename of ["records.csv", "records.xlsx"]) {
    let request;
    globalThis.fetch = async (url, options) => {
      request = { url, options };
      return new Response(JSON.stringify(uploadResult([{ id: 1 }])));
    };
    const file = new File(["test content"], filename);
    const sheetEvents = filename.endsWith(".xlsx") ? { "First harvest": { harvest_date: "2026-07-13" } } : null;
    assert.deepEqual(await uploadHarvestRecordsCsv(18, file, sheetEvents), uploadResult([{ id: 1 }]));
    assert.match(request.url, /\/harvest-records\/upload\?harvest_event_id=18$/);
    assert.equal(request.options.method, "POST");
    assert.equal(request.options.body.get("file").name, filename);
    assert.equal(await request.options.body.get("file").text(), "test content");
    if (sheetEvents) {
      assert.equal(request.options.body.get("sheet_events"), JSON.stringify(sheetEvents));
    }
  }
});

test("the API previews workbook worksheet names", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let request;
  globalThis.fetch = async (url, options) => {
    request = { url, options };
    return new Response(JSON.stringify(["First harvest", "Second harvest"]));
  };
  const file = new File(["workbook"], "records.xlsx");
  assert.deepEqual(await listHarvestUploadWorksheets(file), ["First harvest", "Second harvest"]);
  assert.equal(request.url, "/api/v1/harvest-records/upload/worksheets");
  assert.equal(request.options.body.get("file").name, "records.xlsx");
});

test("XLSX success messages show the imported tab, row count, and tabs not imported", async (t) => {
  const view = await render(t, async () => uploadResult(
    [{ id: 1 }, { id: 2 }],
    [{ name: "First harvest", record_count: 2 }],
    ["Second harvest", "Notes"]
  ));
  choose(view, new File(["test"], "records.xlsx"));
  await importXlsx(view, ["First harvest"]);
  assert.equal(
    view.root.findByProps({ role: "status" }).children[0],
    "Imported 2 records. Tabs imported: “First harvest” (2 records). Tabs not imported: “Second harvest”, “Notes”."
  );
});

test("XLSX summaries handle one record and an empty worksheet", async (t) => {
  for (const count of [0, 1]) {
    const records = Array.from({ length: count }, () => ({ id: 1 }));
    const view = await render(t, async () => uploadResult(records, [{ name: "Harvest", record_count: count }]));
    choose(view, new File(["test"], "records.xlsx"));
    await importXlsx(view);
    const label = count === 1 ? "1 record" : "0 records";
    assert.equal(view.root.findByProps({ role: "status" }).children[0], `Imported ${label}. Tabs imported: “Harvest” (${label}).`);
  }
});

test("choosing another file clears the previous tab summary", async (t) => {
  const view = await render(t, async () => uploadResult([{ id: 1 }], [{ name: "Harvest", record_count: 1 }]));
  choose(view, new File(["test"], "records.xlsx"));
  await importXlsx(view);
  choose(view, new File(["test"], "other.xlsx"));
  assert.equal(view.root.findAllByProps({ role: "status" }).length, 0);
});

test("the success message lists each imported measurement once", async (t) => {
  const view = await render(t, async () => uploadResult([
    { id: 1, dynamic_data: { weight: 12.5, _source: { row: 2 } } },
    { id: 2, dynamic_data: { weight: 9.8, fruit_count: null } }
  ]));
  choose(view, new File(["test"], "records.csv"));
  await act(async () => { await submit(view); });
  assert.equal(
    view.root.findByProps({ role: "status" }).children[0],
    "Imported 2 records. Measurements imported: weight, fruit_count."
  );
});

test("locations and dates are filled in, and worksheets without a plot column are skipped", async (t) => {
  let uploadedEvents;
  const view = await render(
    t,
    async (_file, events) => { uploadedEvents = events; return uploadResult([{ id: 1 }]); },
    async () => [
      worksheet("First", { plot_column: "SN", field_names: ["High tunnel"], harvest_dates: ["2026-07-13"], rows_without_date: 2 }),
      worksheet("Third", { field_names: ["High tunnel"], harvest_dates: ["2026-07-27", "2026-07-28"] }),
      worksheet("Carotenoid", { plot_column: null })
    ]
  );
  choose(view, new File(["test"], "records.xlsx"));
  await act(async () => { await submit(view); });
  const hints = view.root.findAllByType("li").map((row) => row.findByType("p").children.join(""));
  assert.match(hints[0], /SN will be used.*2 rows with no date will use this one.*New field: High tunnel/);
  assert.match(hints[1], /each row's own: Jul 27, 2026, Jul 28, 2026/);
  assert.match(hints[2], /can't be imported/);

  await act(async () => { await submit(view); });
  assert.deepEqual(uploadedEvents, {
    First: { field_name: "High tunnel", harvest_date: "2026-07-13" },
    Third: { field_name: "High tunnel", harvest_date: null },
    Carotenoid: null
  });
});

test("skip all skips every worksheet and one can be turned back on", async (t) => {
  let uploadedEvents;
  const view = await render(
    t,
    async (_file, events) => { uploadedEvents = events; return uploadResult([{ id: 1 }]); },
    async () => [worksheet("First harvest"), worksheet("Notes")]
  );
  choose(view, new File(["test"], "records.xlsx"));
  await act(async () => { await submit(view); });
  setEvent(view, "First harvest", "South Farm", "2026-07-13");

  const skipAll = view.root.findAllByProps({ type: "checkbox" })[0];
  act(() => skipAll.props.onChange({ target: { checked: true } }));
  await act(async () => { await submit(view); });
  assert.equal(uploadedEvents, undefined);
  assert.equal(view.root.findByProps({ role: "status" }).children[0], "Choose at least one worksheet to import.");

  act(() => view.root.findByProps({ "aria-label": "Skip First harvest" }).props.onChange({ target: { checked: false } }));
  await act(async () => { await submit(view); });
  assert.deepEqual(uploadedEvents, {
    "First harvest": { field_name: "South Farm", harvest_date: "2026-07-13" }, Notes: null
  });
});

test("the success message lists created events", async (t) => {
  const view = await render(t, async () => ({
    ...uploadResult([{ id: 1 }]),
    created_events: [{ id: 4, field_name: "South Farm", harvest_date: "2026-07-13" }]
  }));
  choose(view, new File(["test"], "records.csv"));
  await act(async () => { await submit(view); });
  assert.equal(view.root.findByProps({ role: "status" }).children[0], "Imported 1 record. Events created: South Farm, Jul 13, 2026.");
});

import { useEffect, useMemo, useRef, useState } from "react";

import CropRecordForm from "../components/CropRecordForm";
import CropTable from "../components/CropTable";
import CsvUploadForm from "../components/CsvUploadForm";
import HarvestSelector from "../components/HarvestSelector";
import {
  createHarvestRecord,
  deleteHarvestRecord,
  fetchFields,
  fetchHarvestRecords,
  updateHarvestRecord,
  listHarvestUploadWorksheets,
  uploadHarvestRecordsCsv
} from "../services/api";
import { formatHarvestDate, harvestEventLabel } from "../services/format";
import { isMetadataKey } from "../services/recordValidation";

const ENTRY_TABS = [
  { id: "manual", label: "Single record" },
  { id: "import", label: "Import file" }
];

// Measurement names already used in this event, in the order they first appear.
function measurementNames(rows) {
  const names = new Map();
  for (const row of rows) {
    for (const key of Object.keys(row.dynamic_data || {})) {
      if (!isMetadataKey(key) && !names.has(key.toLowerCase())) names.set(key.toLowerCase(), key);
    }
  }
  return [...names.values()];
}

export default function FieldEntryPage() {
  const [harvestEventId, setHarvestEventId] = useState("");
  const [selectedField, setSelectedField] = useState(null);
  const [selectedHarvest, setSelectedHarvest] = useState(null);
  const [rows, setRows] = useState([]);
  const [editingRecord, setEditingRecord] = useState(null);
  const [error, setError] = useState(null);
  const [status, setStatus] = useState(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [loadingRows, setLoadingRows] = useState(false);
  const [retryRows, setRetryRows] = useState(0);
  const [entryMode, setEntryMode] = useState("manual");
  const [fieldNames, setFieldNames] = useState([]);
  const [reloadKey, setReloadKey] = useState(0);
  const tabRefs = useRef({});

  const parsedEventId = Number(harvestEventId);
  const suggestedKeys = useMemo(() => measurementNames(rows), [rows]);

  const refreshRows = async () => {
    if (!Number.isInteger(parsedEventId) || parsedEventId < 1) {
      setRows([]);
      return;
    }

    const result = await fetchHarvestRecords({
      harvest_event_id: parsedEventId,
      page_size: 1000
    });
    setRows(result.records || []);
  };

  useEffect(() => {
    let active = true;
    if (!harvestEventId) {
      setRows([]);
      setLoadingRows(false);
      return;
    }

    setLoadingRows(true);
    const load = async () => {
      try {
        setError(null);
        const result = await fetchHarvestRecords({ harvest_event_id: parsedEventId, page_size: 1000 });
        if (active) setRows(result.records || []);
      } catch (err) {
        if (active) setError(err.message);
      } finally {
        if (active) setLoadingRows(false);
      }
    };

    load();
    return () => { active = false; };
  }, [parsedEventId, retryRows]);

  const requireEventId = () => {
    if (!Number.isInteger(parsedEventId) || parsedEventId < 1) {
      throw new Error("Select a field and harvest event before saving records.");
    }
    return parsedEventId;
  };

  const submitRecord = async (payload) => {
    setError(null);
    setStatus(null);
    const eventId = requireEventId();
    setIsSaving(true);

    try {
      if (editingRecord) {
        await updateHarvestRecord(editingRecord.id, payload);
        setEditingRecord(null);
      } else {
        await createHarvestRecord(eventId, payload);
      }

      try {
        await refreshRows();
      } catch {
        setError("The record was saved, but the list could not refresh. Reload to see the latest records.");
      }
    } finally {
      setIsSaving(false);
    }
  };

  const startEdit = (record) => {
    setEntryMode("manual");
    setStatus(null);
    setEditingRecord(record);
  };

  const handleDelete = async (record) => {
    if (!window.confirm(`Delete the record for plot ${record.plot_number} (#${record.id})? Its photos will be removed too.`)) {
      return;
    }

    try {
      setIsSaving(true);
      setError(null);
      setStatus(null);
      await deleteHarvestRecord(record.id);
      if (editingRecord?.id === record.id) {
        setEditingRecord(null);
      }
      setStatus(`Deleted the record for plot ${record.plot_number}.`);
      await refreshRows();
    } catch (err) {
      setError(err.message);
    } finally {
      setIsSaving(false);
    }
  };

  const previewUpload = async (file) => {
    const [sheets, fields] = await Promise.all([listHarvestUploadWorksheets(file), fetchFields()]);
    setFieldNames(fields.map((field) => field.name));
    return sheets;
  };

  const uploadCsv = async (file, sheetEvents) => {
    const eventId = file.name.toLowerCase().endsWith(".csv") ? requireEventId() : null;
    setIsSaving(true);
    setError(null);
    setStatus(null);
    try {
      const result = await uploadHarvestRecordsCsv(eventId, file, sheetEvents);
      if (result.created_events?.length) setReloadKey((value) => value + 1);
      try {
        await refreshRows();
      } catch {
        setError("The file was imported, but the list could not refresh. Reload to see the latest records.");
      }
      return result;
    } finally {
      setIsSaving(false);
    }
  };

  const handleTabKey = (event, index) => {
    const last = ENTRY_TABS.length - 1;
    const moves = { ArrowRight: index === last ? 0 : index + 1, ArrowLeft: index === 0 ? last : index - 1, Home: 0, End: last };
    if (!(event.key in moves)) return;
    event.preventDefault();
    const next = ENTRY_TABS[moves[event.key]].id;
    setEntryMode(next);
    tabRefs.current[next]?.focus();
  };

  const eventSummary = selectedHarvest
    ? [
        formatHarvestDate(selectedHarvest.harvest_date, { weekday: true }),
        selectedHarvest.harvest_number != null ? `Harvest ${selectedHarvest.harvest_number}` : null,
        `Event #${selectedHarvest.id}`
      ].filter(Boolean).join(" · ")
    : null;

  return (
    <fieldset className="field-entry entry-page" disabled={isSaving}>
      <header className="page-head">
        <h1>{selectedField ? selectedField.name : "Field Entry"}</h1>
        <p className="page-lede">
          {eventSummary
            ?? (selectedField
              ? "Choose a harvest event to start entering plots."
              : "Choose a field and harvest event, then enter plots one at a time or import a spreadsheet.")}
        </p>
        {selectedHarvest?.notes ? <p className="page-note">{selectedHarvest.notes}</p> : null}
      </header>

      <section className="panel selector-panel" aria-label="Where you are recording">
        <HarvestSelector reloadKey={reloadKey} onBusyChange={setIsCreating} onChange={(field, harvest) => {
          setSelectedField(field);
          setSelectedHarvest(harvest);
          setHarvestEventId(harvest ? String(harvest.id) : "");
          setRows([]);
          setEditingRecord(null);
          setStatus(null);
          setError(null);
          setLoadingRows(Boolean(harvest));
        }} />
      </section>

      {error ? (
        <p className="form-error" role="alert">
          {error}{" "}
          <button type="button" className="link-button" disabled={!harvestEventId} onClick={() => setRetryRows((value) => value + 1)}>Reload records</button>
        </p>
      ) : null}
      {status ? <p className="notice notice-success" role="status">{status}</p> : null}

      <div className="workspace">
        <div className="panel entry-panel">
          <div className="tabs" role="tablist" aria-label="Entry method">
            {ENTRY_TABS.map((tab, index) => (
              <button
                key={tab.id}
                ref={(node) => { tabRefs.current[tab.id] = node; }}
                id={`entry-tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={entryMode === tab.id}
                aria-controls={`entry-panel-${tab.id}`}
                tabIndex={entryMode === tab.id ? 0 : -1}
                onClick={() => setEntryMode(tab.id)}
                onKeyDown={(event) => handleTabKey(event, index)}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div
            id="entry-panel-manual"
            role="tabpanel"
            aria-labelledby="entry-tab-manual"
            hidden={entryMode !== "manual"}
            className="tab-panel"
          >
            {!harvestEventId ? (
              <p className="locked-note">Select a field and harvest event above to start entering records.</p>
            ) : null}
            <fieldset className="field-entry" disabled={!harvestEventId || loadingRows || isCreating}>
              <CropRecordForm
                key={`record-${harvestEventId}`}
                record={editingRecord}
                onSubmit={submitRecord}
                onCancelEdit={() => setEditingRecord(null)}
                suggestedKeys={suggestedKeys}
                existingRecords={rows}
                idPrefix="entry"
              />
            </fieldset>
          </div>

          <div
            id="entry-panel-import"
            role="tabpanel"
            aria-labelledby="entry-tab-import"
            hidden={entryMode !== "import"}
            className="tab-panel"
          >
            <CsvUploadForm
              onPreview={previewUpload}
              onUpload={uploadCsv}
              fieldNames={fieldNames}
              eventLabel={selectedField && selectedHarvest ? `${selectedField.name}, ${harvestEventLabel(selectedHarvest)}` : null}
            />
          </div>
        </div>

        <div className="records-column">
          <CropTable
            rows={rows}
            onEdit={startEdit}
            onDelete={handleDelete}
            showContext={false}
            filterable
            loading={loadingRows}
            editingId={editingRecord?.id ?? null}
            title={selectedHarvest ? "Records in this harvest" : "Harvest records"}
            emptyMessage={harvestEventId
              ? "No records in this harvest event yet. Save a plot or import a spreadsheet to add some."
              : "Select a field and harvest event to see its records."}
          />
        </div>
      </div>
    </fieldset>
  );
}

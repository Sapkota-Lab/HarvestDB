import { useEffect, useRef, useState } from "react";

import { createField, createHarvestEvent, fetchFields, fetchHarvestEvents } from "../services/api";
import { harvestEventLabel } from "../services/format";

export default function HarvestSelector({ onChange, onBusyChange, reloadKey = 0 }) {
  const [fields, setFields] = useState([]);
  const [fieldId, setFieldId] = useState("");
  const [harvests, setHarvests] = useState([]);
  const [harvestId, setHarvestId] = useState("");
  const [loadingFields, setLoadingFields] = useState(true);
  const [loadingHarvests, setLoadingHarvests] = useState(false);
  const [fieldError, setFieldError] = useState(null);
  const [harvestError, setHarvestError] = useState(null);
  const [formError, setFormError] = useState(null);
  const [retryFields, setRetryFields] = useState(0);
  const [retryHarvests, setRetryHarvests] = useState(0);
  const [showFieldForm, setShowFieldForm] = useState(false);
  const [showHarvestForm, setShowHarvestForm] = useState(false);
  const [fieldName, setFieldName] = useState("");
  const [harvestDate, setHarvestDate] = useState("");
  const [harvestNumber, setHarvestNumber] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const field = fields.find((item) => String(item.id) === fieldId);

  useEffect(() => {
    let active = true;
    setLoadingFields(true);
    setFieldError(null);
    fetchFields().then((items) => {
      if (active) setFields(items);
    }).catch((error) => {
      if (active) setFieldError(error.message);
    }).finally(() => {
      if (active) setLoadingFields(false);
    });
    return () => { active = false; };
  }, [retryFields, reloadKey]);

  useEffect(() => {
    if (!fieldId) return;
    let active = true;
    setLoadingHarvests(true);
    setHarvestError(null);
    fetchHarvestEvents(fieldId).then((items) => {
      if (active) setHarvests(items);
    }).catch((error) => {
      if (active) setHarvestError(error.message);
    }).finally(() => {
      if (active) setLoadingHarvests(false);
    });
    return () => { active = false; };
  }, [fieldId, retryHarvests, reloadKey]);

  const selectField = (nextField) => {
    setFieldId(nextField ? String(nextField.id) : "");
    setHarvestId("");
    setHarvests([]);
    setLoadingHarvests(Boolean(nextField));
    setHarvestError(null);
    setShowHarvestForm(false);
    setFormError(null);
    setHarvestDate("");
    setHarvestNumber("");
    setNotes("");
    onChange(nextField, null);
  };

  const closeForms = () => {
    setShowFieldForm(false);
    setShowHarvestForm(false);
    setFormError(null);
  };

  const saveField = async (event) => {
    event.preventDefault();
    if (submitting.current) return;
    if (!fieldName.trim()) {
      setFormError("Enter a field name.");
      return;
    }
    submitting.current = true;
    setBusy(true);
    onBusyChange(true);
    setFormError(null);
    try {
      const created = await createField({ name: fieldName.trim() });
      setFieldError(null);
      setFields((items) => [...items, created].sort((a, b) => a.name.localeCompare(b.name)));
      selectField(created);
      setFieldName("");
      setShowFieldForm(false);
    } catch (error) {
      setFormError(error.message);
    } finally {
      submitting.current = false;
      setBusy(false);
      onBusyChange(false);
    }
  };

  const saveHarvest = async (event) => {
    event.preventDefault();
    if (submitting.current || !field) return;
    if (!harvestDate || (harvestNumber && (!Number.isInteger(Number(harvestNumber)) || Number(harvestNumber) < 1))) {
      setFormError("Enter a harvest date and a positive whole number if providing a harvest number.");
      return;
    }
    submitting.current = true;
    setBusy(true);
    onBusyChange(true);
    setFormError(null);
    try {
      const created = await createHarvestEvent(field.id, {
        harvest_date: harvestDate,
        harvest_number: harvestNumber ? Number(harvestNumber) : null,
        notes: notes.trim() || null
      });
      setHarvestError(null);
      setHarvests((items) => [...items, created].sort((a, b) =>
        b.harvest_date.localeCompare(a.harvest_date) || b.id - a.id
      ));
      setHarvestId(String(created.id));
      onChange(field, created);
      setShowHarvestForm(false);
      setHarvestDate("");
      setHarvestNumber("");
      setNotes("");
    } catch (error) {
      setFormError(error.message);
    } finally {
      submitting.current = false;
      setBusy(false);
      onBusyChange(false);
    }
  };

  const harvestDisabled = !fieldId || loadingHarvests || Boolean(harvestError);
  let harvestHint = null;
  if (!fieldId) harvestHint = "Choose a field first.";
  else if (!loadingHarvests && !harvestError && harvests.length === 0) harvestHint = "No harvest events for this field yet.";

  return (
    <fieldset className="field-entry selector" disabled={busy} aria-busy={busy}>
      <legend className="sr-only">Field and harvest event</legend>
      <div className="selector-grid">
        <div className="selector-step">
          <div className="selector-label">
            <label htmlFor="select-field">Field</label>
            <button
              type="button"
              className="link-button"
              disabled={loadingFields}
              aria-expanded={showFieldForm}
              aria-controls="add-field-panel"
              onClick={() => {
                setShowFieldForm(!showFieldForm);
                setShowHarvestForm(false);
                setFormError(null);
              }}
            >Add field</button>
          </div>
          <select
            id="select-field"
            name="field_id"
            value={fieldId}
            disabled={loadingFields}
            aria-describedby={!loadingFields && !fieldError && fields.length === 0 ? "field-empty" : undefined}
            onChange={(event) => {
              selectField(fields.find((item) => String(item.id) === event.target.value) || null);
            }}
          >
            <option value="">{loadingFields ? "Loading fields…" : "Select a field"}</option>
            {fields.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
          {!loadingFields && !fieldError && fields.length === 0 && (
            <p id="field-empty" className="field-hint">No fields yet. Add one to get started.</p>
          )}
        </div>

        <div className="selector-step">
          <div className="selector-label">
            <label htmlFor="select-harvest">Harvest event</label>
            <button
              type="button"
              className="link-button"
              disabled={!fieldId || loadingHarvests}
              aria-expanded={showHarvestForm}
              aria-controls="new-harvest-panel"
              onClick={() => {
                setShowHarvestForm(!showHarvestForm);
                setShowFieldForm(false);
                setFormError(null);
              }}
            >New harvest event</button>
          </div>
          <select
            id="select-harvest"
            name="harvest_event_id"
            value={harvestId}
            disabled={harvestDisabled}
            aria-describedby={harvestHint ? "harvest-hint" : undefined}
            onChange={(event) => {
              const harvest = harvests.find((item) => String(item.id) === event.target.value) || null;
              setHarvestId(harvest ? String(harvest.id) : "");
              onChange(field, harvest);
            }}
          >
            <option value="">{loadingHarvests ? "Loading harvest events…" : "Select a harvest event"}</option>
            {harvests.map((item) => (
              <option key={item.id} value={item.id}>{harvestEventLabel(item)}</option>
            ))}
          </select>
          {harvestHint ? <p id="harvest-hint" className="field-hint">{harvestHint}</p> : null}
        </div>
      </div>

      {fieldError && (
        <p className="form-error" role="alert">
          {fieldError}{" "}
          <button type="button" className="link-button" onClick={() => setRetryFields((value) => value + 1)}>Retry fields</button>
        </p>
      )}
      {harvestError && (
        <p className="form-error" role="alert">
          {harvestError}{" "}
          <button type="button" className="link-button" onClick={() => setRetryHarvests((value) => value + 1)}>Retry harvest events</button>
        </p>
      )}

      {showFieldForm && (
        <form id="add-field-panel" className="inline-panel" aria-label="Add field" onSubmit={saveField}>
          <h3>Add a field</h3>
          <div className="inline-panel-row">
            <div className="form-field grow">
              <label htmlFor="new-field-name">Field name</label>
              <input
                id="new-field-name"
                name="field_name"
                value={fieldName}
                onChange={(event) => setFieldName(event.target.value)}
                required
                maxLength={128}
                autoComplete="off"
                autoFocus
              />
            </div>
            <div className="inline-panel-actions">
              <button className="primary" type="submit" disabled={loadingFields}>{busy ? "Saving…" : "Create field"}</button>
              <button className="secondary" type="button" onClick={closeForms}>Cancel</button>
            </div>
          </div>
        </form>
      )}

      {showHarvestForm && (
        <form id="new-harvest-panel" className="inline-panel" aria-label="New harvest event" onSubmit={saveHarvest}>
          <h3>New harvest event for {field?.name}</h3>
          <div className="inline-panel-grid">
            <div className="form-field">
              <label htmlFor="new-harvest-date">Harvest date</label>
              <input
                id="new-harvest-date"
                name="harvest_date"
                type="date"
                value={harvestDate}
                onChange={(event) => setHarvestDate(event.target.value)}
                required
                autoFocus
              />
            </div>
            <div className="form-field">
              <label htmlFor="new-harvest-number">
                Harvest number <span className="optional">optional</span>
              </label>
              <input
                id="new-harvest-number"
                name="harvest_number"
                type="number"
                inputMode="numeric"
                min="1"
                step="1"
                value={harvestNumber}
                onChange={(event) => setHarvestNumber(event.target.value)}
              />
            </div>
            <div className="form-field span-all">
              <label htmlFor="new-harvest-notes">
                Notes <span className="optional">optional</span>
              </label>
              <textarea
                id="new-harvest-notes"
                name="harvest_notes"
                rows="2"
                maxLength={2048}
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
              />
            </div>
          </div>
          <div className="inline-panel-actions">
            <button className="primary" type="submit">{busy ? "Saving…" : "Create harvest event"}</button>
            <button className="secondary" type="button" onClick={closeForms}>Cancel</button>
          </div>
        </form>
      )}

      {formError && <p className="form-error" role="alert">{formError}</p>}
    </fieldset>
  );
}

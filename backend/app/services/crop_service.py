import csv
import io
import json
import math
import re
from contextlib import contextmanager
from datetime import date, datetime, time, timedelta
from xml.etree.ElementTree import ParseError
from zipfile import BadZipFile

from openpyxl import load_workbook
from openpyxl.utils import get_column_letter
from openpyxl.utils.exceptions import InvalidFileException
from sqlalchemy.orm import Session

from app.models.field import Field
from app.models.harvest_event import HarvestEvent
from app.models.harvest_record import HarvestRecord
from app.schemas.harvest_record import (
    CreatedEvent,
    HarvestRecordCreate,
    HarvestRecordQueryRead,
    HarvestRecordRead,
    HarvestRecordUpdate,
    HarvestUploadRead,
    ImportedSheet,
    SheetEvent,
    WorksheetPreview,
)
from app.schemas.harvest_record_filter import HarvestRecordFilter

# Keep in sync with parseMeasurementValue in frontend/src/services/recordValidation.js
NUMBER = re.compile(r"-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][-+]?[0-9]+)?")
MAX_SAFE_INTEGER = 2**53 - 1
NOT_A_NUMBER = re.compile(r"[-+]?(nan|inf|infinity)", re.IGNORECASE)

FIELD_COLUMNS = {"location", "field", "field_name"}
DATE_COLUMNS = {"date of harvest", "harvest_date"}


class CropService:
    def create(
        self, db: Session, payload: HarvestRecordCreate, harvest_event_id: int
    ) -> HarvestRecordRead | None:
        if db.get(HarvestEvent, harvest_event_id) is None:
            return None

        record = HarvestRecord(
            harvest_event_id=harvest_event_id,
            plot_number=payload.plot_number,
            dynamic_data=payload.dynamic_data,
        )
        db.add(record)
        db.commit()
        db.refresh(record)
        return _to_read(record)

    def update(
        self, db: Session, record_id: int, payload: HarvestRecordUpdate
    ) -> HarvestRecordRead | None:
        record = db.get(HarvestRecord, record_id)
        if record is None:
            return None

        updates = payload.model_dump(exclude_unset=True)
        if "plot_number" in updates:
            record.plot_number = updates["plot_number"]
        if "dynamic_data" in updates:
            record.dynamic_data = updates["dynamic_data"]

        db.commit()
        db.refresh(record)
        return _to_read(record)

    def delete(self, db: Session, record_id: int) -> bool:
        record = db.get(HarvestRecord, record_id)
        if record is None:
            return False

        db.delete(record)
        db.commit()
        return True

    def import_csv(self, db: Session, csv_text: str, harvest_event_id: int) -> list[HarvestRecordRead]:
        reader = csv.reader(io.StringIO(csv_text))
        headers = [header.strip() for header in next(reader, [])]
        if not any(headers):
            raise ValueError("CSV file must include a header row")
        plot_column = _find_plot_column(headers)

        records = []
        for _row_number, _row, record in _build_records(headers, enumerate(reader, start=2), plot_column):
            record.harvest_event_id = harvest_event_id
            records.append(record)
        db.add_all(records)
        db.commit()
        return [_to_read(record) for record in records]

    def preview_xlsx_worksheets(self, raw: bytes) -> list[WorksheetPreview]:
        with _open_workbooks(raw) as (_workbook, cached):
            return [_preview_worksheet(sheet) for sheet in cached.worksheets]

    def import_xlsx(
        self, db: Session, raw: bytes, sheet_events: dict[str, SheetEvent | None]
    ) -> HarvestUploadRead:
        imported_sheets = []
        skipped_sheets = []
        records = []
        with _open_workbooks(raw) as (workbook, cached):
            if set(sheet_events) != {sheet.title for sheet in workbook.worksheets}:
                raise ValueError("Choose an event or skip each worksheet")

            for sheet in workbook.worksheets:
                sheet_event = sheet_events[sheet.title]
                if sheet_event is None:
                    skipped_sheets.append(sheet.title)
                    continue
                try:
                    sheet_records = _read_worksheet(sheet, cached[sheet.title], sheet_event)
                except ValueError as exc:
                    raise ValueError(f"{sheet.title}: {exc}") from exc
                records.extend(sheet_records)
                imported_sheets.append(
                    ImportedSheet(name=sheet.title, record_count=len(sheet_records))
                )

        try:
            created_events = _assign_events(db, records)
        except ValueError:
            db.rollback()
            raise
        saved = [record for _field_name, _harvest_date, record in records]
        db.add_all(saved)
        db.commit()
        return HarvestUploadRead(
            records=[_to_read(record) for record in saved],
            imported_sheets=imported_sheets,
            skipped_sheets=skipped_sheets,
            created_events=created_events,
        )

    def list_records(
        self, db: Session, filters: HarvestRecordFilter
    ) -> tuple[list[HarvestRecordQueryRead], int]:
        query = (
            db.query(HarvestRecord, HarvestEvent.harvest_date, Field.name.label("field_name"))
            .select_from(HarvestRecord)
            .join(HarvestEvent, HarvestRecord.harvest_event_id == HarvestEvent.id)
            .join(Field, HarvestEvent.field_id == Field.id)
        )

        if filters.harvest_event_id is not None:
            query = query.filter(HarvestRecord.harvest_event_id == filters.harvest_event_id)
        if filters.field_id is not None:
            query = query.filter(HarvestEvent.field_id == filters.field_id)
        if filters.plot_number is not None:
            query = query.filter(HarvestRecord.plot_number.ilike(f"%{filters.plot_number}%"))
        if filters.harvest_date_from is not None:
            query = query.filter(HarvestEvent.harvest_date >= filters.harvest_date_from)
        if filters.harvest_date_to is not None:
            query = query.filter(HarvestEvent.harvest_date <= filters.harvest_date_to)

        total_count = query.count()
        query = query.order_by(HarvestRecord.id)
        offset = (filters.page - 1) * filters.page_size
        records = query.offset(offset).limit(filters.page_size).all()

        return [
            HarvestRecordQueryRead(
                **HarvestRecordRead.model_validate(record).model_dump(),
                harvest_date=harvest_date,
                field_name=field_name,
            )
            for record, harvest_date, field_name in records
        ], total_count


def _to_read(record: HarvestRecord) -> HarvestRecordRead:
    return HarvestRecordRead(
        id=record.id,
        harvest_event_id=record.harvest_event_id,
        plot_number=record.plot_number,
        dynamic_data=record.dynamic_data or {},
        created_at=record.created_at,
    )


@contextmanager
def _open_workbooks(raw: bytes):
    # openpyxl returns either formulas or their saved results, so open the file both ways.
    workbooks = []
    try:
        for data_only in (False, True):
            workbooks.append(load_workbook(io.BytesIO(raw), read_only=True, data_only=data_only))
        if not workbooks[0].worksheets:
            raise ValueError("XLSX file must contain a worksheet")
        yield workbooks
    except (BadZipFile, InvalidFileException, ParseError, KeyError, EOFError, OSError) as exc:
        raise ValueError("Could not read XLSX file. Upload a valid, unencrypted .xlsx workbook.") from exc
    finally:
        for workbook in workbooks:
            workbook.close()


def _preview_worksheet(sheet) -> WorksheetPreview:
    rows = sheet.iter_rows(values_only=True)
    headers = _header_names(next(rows, ()))
    preview = WorksheetPreview(name=sheet.title)
    try:
        preview.plot_column = _find_plot_column(headers)
    except ValueError:
        return preview

    field_names = {}
    harvest_dates = set()
    for values in rows:
        try:
            row = _clean_row(headers, values)
        except ValueError:
            continue
        if not _has_data(row, preview.plot_column):
            continue

        field_name = _first_value(row, FIELD_COLUMNS)
        if field_name is None:
            preview.rows_without_field += 1
        else:
            field_names.setdefault(_field_key(field_name), " ".join(str(field_name).split()))

        try:
            harvest_dates.add(_to_date(_first_value(row, DATE_COLUMNS)))
        except ValueError:
            preview.rows_without_date += 1

    preview.field_names = list(field_names.values())
    preview.harvest_dates = sorted(harvest_dates)
    return preview


def _read_worksheet(sheet, cached_sheet, sheet_event: SheetEvent) -> list[tuple]:
    rows = sheet.iter_rows()
    cached_rows = cached_sheet.iter_rows()
    next(rows, None)
    headers = _header_names(cell.value for cell in next(cached_rows, ()))
    if not any(headers):
        raise ValueError("worksheet must include a header row")
    plot_column = _find_plot_column(headers)

    def row_values():
        for row_number, (cells, cached_cells) in enumerate(zip(rows, cached_rows), start=2):
            if any(cell.data_type == "e" for cell in (*cells, *cached_cells)):
                raise ValueError(f"Row {row_number}: fix Excel cell errors before uploading")
            if any(
                cell.data_type == "f" and cached_cell.value is None
                for cell, cached_cell in zip(cells, cached_cells)
            ):
                raise ValueError(f"Row {row_number}: replace formulas with values before uploading")
            yield row_number, [cell.value for cell in cached_cells]

    records = []
    for row_number, row, record in _build_records(headers, row_values(), plot_column):
        try:
            field_name = sheet_event.field_name or _first_value(row, FIELD_COLUMNS)
            if field_name is None:
                raise ValueError("no location. Enter one for this worksheet.")
            field_name = " ".join(str(field_name).split())
            if len(field_name) > 128:
                raise ValueError("location must be 128 characters or fewer")
            harvest_date = sheet_event.harvest_date or _to_date(_first_value(row, DATE_COLUMNS))
        except ValueError as exc:
            raise ValueError(f"Row {row_number}: {exc}") from exc
        records.append((field_name, harvest_date, record))
    return records


def _assign_events(db: Session, records: list[tuple]) -> list[CreatedEvent]:
    fields = {}
    for field in db.query(Field).order_by(Field.id):
        fields.setdefault(_field_key(field.name), field)

    event_ids = {}
    created_events = []
    for field_name, harvest_date, record in records:
        key = (_field_key(field_name), harvest_date)
        if key not in event_ids:
            field = fields.get(key[0])
            if field is None:
                field = Field(name=field_name)
                db.add(field)
                db.flush()
                fields[key[0]] = field

            events = (
                db.query(HarvestEvent)
                .filter(HarvestEvent.field_id == field.id, HarvestEvent.harvest_date == harvest_date)
                .all()
            )
            if len(events) > 1:
                raise ValueError(
                    f"{field.name} has more than one harvest event on {harvest_date}. "
                    "Save the worksheet as a CSV and upload it to the event you want."
                )
            if events:
                event = events[0]
            else:
                event = HarvestEvent(field_id=field.id, harvest_date=harvest_date)
                db.add(event)
                db.flush()
                created_events.append(
                    CreatedEvent(id=event.id, field_name=field.name, harvest_date=harvest_date)
                )
            event_ids[key] = event.id
        record.harvest_event_id = event_ids[key]
    return created_events


def _build_records(headers: list[str], rows, plot_column: str):
    for row_number, values in rows:
        try:
            row = _clean_row(headers, values)
            if not _has_data(row, plot_column):
                continue
            if plot_column == "SN" and row["SN"] is None:
                row["SN"] = f"Row {row_number}"
            payload = _row_to_payload(row, plot_column)
        except ValueError as exc:
            raise ValueError(f"Row {row_number}: {exc}") from exc
        yield row_number, row, HarvestRecord(
            plot_number=payload.plot_number, dynamic_data=payload.dynamic_data
        )


def _header_names(values) -> list[str]:
    return [str(value).strip() if value is not None else "" for value in values]


def _has_data(row: dict, plot_column: str) -> bool:
    # SN is often filled in ahead of time, so a row with nothing else is blank.
    return any(
        value is not None
        for header, value in row.items()
        if plot_column != "SN" or header != "SN"
    )


def _first_value(row: dict, names: set[str]):
    for header, value in row.items():
        if header.lower() in names and value is not None:
            return value
    return None


def _field_key(name) -> str:
    return "".join(str(name).lower().split())


def _to_date(value) -> date:
    if value is None:
        raise ValueError("no harvest date. Enter one for this worksheet.")
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    try:
        return date.fromisoformat(str(value))
    except ValueError as exc:
        raise ValueError(f"could not read the date {value}. Use YYYY-MM-DD.") from exc


def _find_plot_column(headers: list[str]) -> str:
    reserved = [header for header in headers if header.startswith("_")]
    if reserved:
        raise ValueError(f"Column names must not start with _: {', '.join(reserved)}")
    for name in ("plot_number", "SN"):
        if name in headers:
            return name
    raise ValueError("Missing required column: plot_number")


def _clean_row(headers: list[str], values: list) -> dict:
    row = {header: None for header in headers if header}
    for index, value in enumerate(values):
        if isinstance(value, str):
            value = value.strip()
        if value is None or value == "":
            continue
        header = headers[index] if index < len(headers) else ""
        if not header:
            header = f"Column {get_column_letter(index + 1)}"
        if row.get(header) not in (None, value):
            raise ValueError(f"{header} appears twice with different values")
        row[header] = value
    return row


def _row_to_payload(row: dict, plot_column: str) -> HarvestRecordCreate:
    measurements = dict(row)
    plot_number = measurements.pop(plot_column)
    if plot_number is None:
        raise ValueError("plot_number is required")

    dynamic_data = _parse_dynamic_data(measurements.pop("dynamic_data", None))
    for name, value in measurements.items():
        if name in dynamic_data:
            raise ValueError(f"{name} is in both its own column and dynamic_data")
        try:
            dynamic_data[name] = _parse_measurement(value)
        except ValueError as exc:
            raise ValueError(f"{name}: {exc}") from exc

    return HarvestRecordCreate(plot_number=str(plot_number), dynamic_data=dynamic_data)


def _parse_dynamic_data(value) -> dict:
    if value is None:
        return {}
    try:
        data = _load_json(str(value))
    except json.JSONDecodeError as exc:
        raise ValueError("dynamic_data must be valid JSON") from exc
    if not isinstance(data, dict):
        raise ValueError("dynamic_data must be a JSON object")
    return data


def _parse_measurement(value):
    if isinstance(value, datetime):
        return value.date().isoformat() if value.time() == time() else str(value)
    if isinstance(value, (date, time, timedelta)):
        return str(value)
    if isinstance(value, float) and not math.isfinite(value):
        raise ValueError("NaN and Infinity are not allowed. Leave missing values blank.")
    if not isinstance(value, str):
        return value

    if NOT_A_NUMBER.fullmatch(value):
        raise ValueError(f"{value} is not allowed. Leave missing values blank.")
    if NUMBER.fullmatch(value):
        number = float(value)
        if not number.is_integer():
            return number if math.isfinite(number) else value
        return int(number) if abs(number) <= MAX_SAFE_INTEGER else value
    if value in ("true", "false"):
        return value == "true"
    if value.startswith(("[", "{")):
        try:
            return _load_json(value)
        except json.JSONDecodeError as exc:
            raise ValueError("lists and groups must be valid JSON, such as [1, 2]") from exc
    return value


def _load_json(text: str):
    def reject_constant(name):
        raise ValueError(f"{name} is not allowed. Use null for missing values.")

    return json.loads(text, parse_constant=reject_constant)

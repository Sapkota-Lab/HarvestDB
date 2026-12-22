import csv
import io
import json
import math
import re
from datetime import date, datetime, time, timedelta
from xml.etree.ElementTree import ParseError
from zipfile import BadZipFile

from openpyxl import load_workbook
from openpyxl.utils.exceptions import InvalidFileException
from sqlalchemy.orm import Session

from app.models.field import Field
from app.models.harvest_event import HarvestEvent
from app.models.harvest_record import HarvestRecord
from app.schemas.harvest_record import HarvestRecordCreate, HarvestRecordQueryRead, HarvestRecordRead, HarvestRecordUpdate, HarvestUploadRead, ImportedSheet
from app.schemas.harvest_record_filter import HarvestRecordFilter

# These match parseMeasurementValue in frontend/src/services/recordValidation.js,
# so a value is stored the same way whether it is typed in or uploaded.
NUMBER = re.compile(r"-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][-+]?[0-9]+)?")
MAX_SAFE_INTEGER = 2**53 - 1  # Largest whole number JavaScript can store exactly

NOT_A_NUMBER = re.compile(r"[-+]?(nan|inf|infinity)", re.IGNORECASE)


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
        _check_headers(headers)

        records = self._build_records(headers, enumerate(reader, start=2), harvest_event_id)
        db.add_all(records)
        db.commit()
        return [_to_read(record) for record in records]

    def list_xlsx_worksheets(self, raw: bytes) -> list[str]:
        workbook = None
        try:
            workbook = load_workbook(io.BytesIO(raw), read_only=True, data_only=False)
            if not workbook.worksheets:
                raise ValueError("XLSX file must contain a worksheet")
            return [sheet.title for sheet in workbook.worksheets]
        except (BadZipFile, InvalidFileException, ParseError, KeyError, EOFError, OSError) as exc:
            raise ValueError("Could not read XLSX file. Upload a valid, unencrypted .xlsx workbook.") from exc
        finally:
            if workbook is not None:
                workbook.close()

    def import_xlsx(
        self, db: Session, raw: bytes, sheet_event_ids: dict[str, int | None]
    ) -> HarvestUploadRead:
        workbook = None
        try:
            workbook = load_workbook(io.BytesIO(raw), read_only=True, data_only=False)
            if not workbook.worksheets:
                raise ValueError("XLSX file must contain a worksheet")

            sheet_names = [sheet.title for sheet in workbook.worksheets]
            if set(sheet_event_ids) != set(sheet_names):
                raise ValueError("Choose an event or skip each worksheet")

            imported_sheets = []
            skipped_sheets = []
            records = []
            for sheet in workbook.worksheets:
                harvest_event_id = sheet_event_ids[sheet.title]
                if harvest_event_id is None:
                    skipped_sheets.append(sheet.title)
                    continue

                rows = sheet.iter_rows()
                header_cells = next(rows, ())
                headers = [
                    str(cell.value).strip() if cell.value is not None else ""
                    for cell in header_cells
                ]
                if not any(headers):
                    raise ValueError(f"{sheet.title}: worksheet must include a header row")

                def worksheet_rows():
                    for row_number, cells in enumerate(rows, start=2):
                        if any(cell.data_type == "f" for cell in cells):
                            raise ValueError(
                                f"Row {row_number}: replace formulas with values before uploading"
                            )
                        if any(cell.data_type == "e" for cell in cells):
                            raise ValueError(
                                f"Row {row_number}: fix Excel cell errors before uploading"
                            )
                        yield row_number, [cell.value for cell in cells]

                try:
                    _check_headers(headers)
                    sheet_records = self._build_records(headers, worksheet_rows(), harvest_event_id)
                except ValueError as exc:
                    raise ValueError(f"{sheet.title}: {exc}") from exc

                records.extend(sheet_records)
                imported_sheets.append(
                    ImportedSheet(name=sheet.title, record_count=len(sheet_records))
                )

            db.add_all(records)
            db.commit()
            return HarvestUploadRead(
                records=[_to_read(record) for record in records],
                imported_sheets=imported_sheets,
                skipped_sheets=skipped_sheets,
            )
        except (BadZipFile, InvalidFileException, ParseError, KeyError, EOFError, OSError) as exc:
            raise ValueError("Could not read XLSX file. Upload a valid, unencrypted .xlsx workbook.") from exc
        finally:
            if workbook is not None:
                workbook.close()

    def _build_records(
        self, headers: list[str], rows, harvest_event_id: int
    ) -> list[HarvestRecord]:
        records: list[HarvestRecord] = []
        for row_number, values in rows:
            try:
                row = _clean_row(headers, values)
                if all(value is None for value in row.values()):
                    continue
                payload = _row_to_payload(row)
            except ValueError as exc:
                raise ValueError(f"Row {row_number}: {exc}") from exc

            records.append(
                HarvestRecord(
                    harvest_event_id=harvest_event_id,
                    plot_number=payload.plot_number,
                    dynamic_data=payload.dynamic_data,
                )
            )
        return records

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


def _check_headers(headers: list[str]) -> None:
    named_headers = [header for header in headers if header]
    if "plot_number" not in named_headers:
        raise ValueError("Missing required column: plot_number")

    repeated = sorted({header for header in named_headers if named_headers.count(header) > 1})
    if repeated:
        raise ValueError(f"Column names must not be repeated: {', '.join(repeated)}")

    reserved = [header for header in named_headers if header.startswith("_")]
    if reserved:
        raise ValueError(f"Column names must not start with _: {', '.join(reserved)}")


def _clean_row(headers: list[str], values: list) -> dict:
    # Start with every column so a short row still gets blank values.
    row = {header: None for header in headers if header}
    for index, value in enumerate(values):
        if isinstance(value, str):
            value = value.strip()
        if value is None or value == "":
            continue
        header = headers[index] if index < len(headers) else ""
        if not header:
            raise ValueError(f"column {index + 1} has a value but no column name")
        row[header] = value
    return row


def _row_to_payload(row: dict) -> HarvestRecordCreate:
    measurements = dict(row)
    plot_number = measurements.pop("plot_number")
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
    # Excel cells can already be numbers, booleans, or dates. CSV values are always text.
    if isinstance(value, datetime):
        # Excel stores plain dates as midnight. Keep the time if there is one.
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
            # float() turns something like 1e999 into infinity, so keep that as text.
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
    # Python accepts NaN and Infinity in JSON, but PostgreSQL can't store them.
    def reject_constant(name):
        raise ValueError(f"{name} is not allowed. Use null for missing values.")

    def parse_float(number_text):
        number = float(number_text)
        if not math.isfinite(number):
            raise ValueError(f"{number_text} is too large")
        return number

    return json.loads(text, parse_constant=reject_constant, parse_float=parse_float)

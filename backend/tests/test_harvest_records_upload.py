from datetime import date, datetime
from io import BytesIO, StringIO
import csv
import json

import pytest
from fastapi.testclient import TestClient
from openpyxl import Workbook
from sqlalchemy import create_engine, func, select
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.compiler import compiles
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app.db.base import Base
from app.core.config import settings
from app.core.security import get_current_user
from app.db.session import get_db
from app.main import app
from app.models.field import Field
from app.models.harvest_event import HarvestEvent
from app.models.harvest_record import HarvestRecord


@compiles(JSONB, "sqlite")
def sqlite_jsonb(_type, _compiler, **_kwargs):
    return "JSON"


@pytest.fixture()
def database():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        db.add(Field(id=1, name="Lexington"))
        db.flush()
        db.add(HarvestEvent(id=1, field_id=1, harvest_date=date(2026, 10, 23)))
        db.add(HarvestEvent(id=2, field_id=1, harvest_date=date(2026, 10, 24)))
        db.commit()
        yield db
    engine.dispose()


@pytest.fixture()
def client(database):
    previous = app.dependency_overrides.copy()
    app.dependency_overrides[get_db] = lambda: database
    app.dependency_overrides[get_current_user] = lambda: object()
    try:
        with TestClient(app) as test_client:
            yield test_client
    finally:
        app.dependency_overrides = previous


FIRST_EVENT = {"field_name": "Lexington", "harvest_date": "2026-10-23"}
SECOND_EVENT = {"field_name": "Lexington", "harvest_date": "2026-10-24"}


def _upload(client, content, filename="records.csv", event_id=1, sheet_events=None):
    data = None
    if filename.lower().endswith(".xlsx"):
        data = {
            "sheet_events": json.dumps(
                {"First harvest": FIRST_EVENT} if sheet_events is None else sheet_events
            )
        }
    return client.post(
        "/api/v1/harvest-records/upload",
        params={"harvest_event_id": event_id},
        data=data,
        files={"file": (filename, content, "application/octet-stream")},
    )


def test_upload_parses_valid_rows(client, database) -> None:
    csv_text = (
        "plot_number,dynamic_data\n"
        'A-1,"{""genotype"": ""G1"", ""count"": 10}"\n'
        "A-2,\n"
    )

    response = _upload(client, csv_text)

    assert response.status_code == 200
    records = response.json()["records"]
    assert len(records) == 2
    assert records[0]["plot_number"] == "A-1"
    assert records[0]["harvest_event_id"] == 1
    assert records[0]["dynamic_data"] == {"genotype": "G1", "count": 10}
    assert records[1]["dynamic_data"] == {}
    assert response.json()["imported_sheets"] == []
    assert response.json()["skipped_sheets"] == []
    assert database.scalar(select(func.count()).select_from(HarvestRecord)) == 2


@pytest.mark.parametrize("filename", ["records.txt", "records.xls", "records.xlsx.exe"])
def test_upload_rejects_unsupported_file(client, filename) -> None:
    response = client.post(
        "/api/v1/harvest-records/upload",
        params={"harvest_event_id": 1},
        files={"file": (filename, "genotype\nA\n", "text/plain")},
    )

    assert response.status_code == 400


def test_upload_rejects_missing_required_column(client) -> None:
    csv_text = "dynamic_data\n{}\n"

    response = _upload(client, csv_text)

    assert response.status_code == 400
    assert response.json()["detail"] == "Missing required column: plot_number"


def test_upload_rejects_invalid_dynamic_data(client) -> None:
    response = _upload(client, "plot_number,dynamic_data\nA-1,not-json\n")

    assert response.status_code == 400
    assert response.json()["detail"] == "Row 2: dynamic_data must be valid JSON"


def make_xlsx(rows, second_sheet=None):
    workbook = Workbook()
    workbook.active.title = "First harvest"
    for row in rows:
        workbook.active.append(row)
    if second_sheet:
        sheet = workbook.create_sheet("Other harvest")
        for row in second_sheet:
            sheet.append(row)
    output = BytesIO()
    workbook.save(output)
    workbook.close()
    return output.getvalue()


@pytest.mark.parametrize("filename", ["records.csv", "records.xlsx"])
def test_upload_size_limit_accepts_boundary_and_rejects_larger_file(client, database, monkeypatch, filename):
    content = (b"plot_number\nA-1\n" if filename.endswith(".csv")
               else make_xlsx([["plot_number"], ["A-1"]]))
    monkeypatch.setattr(settings, "max_harvest_upload_bytes", len(content))

    accepted = _upload(client, content, filename)
    assert accepted.status_code == 200
    assert database.scalar(select(func.count()).select_from(HarvestRecord)) == 1

    rejected = _upload(client, content + b"x", filename)
    assert rejected.status_code == 413
    assert "upload limit" in rejected.json()["detail"]
    assert database.scalar(select(func.count()).select_from(HarvestRecord)) == 1


def test_worksheet_preview_enforces_upload_size_limit(client, monkeypatch):
    content = make_xlsx([["plot_number"], ["A-1"]])
    monkeypatch.setattr(settings, "max_harvest_upload_bytes", len(content))
    def preview(data):
        return client.post(
            "/api/v1/harvest-records/upload/worksheets",
            files={"file": ("records.xlsx", data, "application/octet-stream")},
        )

    assert preview(content).status_code == 200
    response = preview(content + b"x")
    assert response.status_code == 413
    assert "upload limit" in response.json()["detail"]


def test_xlsx_upload_saves_numeric_and_text_plot_numbers(client, database):
    workbook = make_xlsx([
        ["plot_number", "dynamic_data"],
        [0, '{"weight": 12.5, "count": 0}'],
        [12, None],
        ["0013", "{}"],
    ])
    response = _upload(client, workbook, "records.XLSX")
    assert response.status_code == 200
    records = response.json()["records"]
    assert [record["plot_number"] for record in records] == ["0", "12", "0013"]
    assert records[0]["dynamic_data"] == {"weight": 12.5, "count": 0}
    assert records[1]["dynamic_data"] == {}
    assert all(record["harvest_event_id"] == 1 for record in records)
    assert response.json()["imported_sheets"] == [{"name": "First harvest", "record_count": 3}]
    assert response.json()["skipped_sheets"] == []
    assert database.scalar(select(func.count()).select_from(HarvestRecord)) == 3


def test_xlsx_imports_each_worksheet_to_its_selected_event(client):
    workbook = make_xlsx(
        [["plot_number"], ["A-1"], [], ["A-2"]],
        second_sheet=[["plot_number"], ["B-1"]],
    )
    response = _upload(
        client,
        workbook,
        "records.xlsx",
        sheet_events={"First harvest": FIRST_EVENT, "Other harvest": SECOND_EVENT},
    )
    assert response.status_code == 200
    records = response.json()["records"]
    assert [(record["plot_number"], record["harvest_event_id"]) for record in records] == [
        ("A-1", 1),
        ("A-2", 1),
        ("B-1", 2),
    ]
    assert response.json()["imported_sheets"] == [
        {"name": "First harvest", "record_count": 2},
        {"name": "Other harvest", "record_count": 1},
    ]
    assert response.json()["skipped_sheets"] == []


def test_xlsx_can_skip_non_harvest_worksheets(client):
    workbook = make_xlsx(
        [["plot_number"], ["A-1"]],
        second_sheet=[["Notes"], ["not a record"]],
    )
    response = _upload(
        client,
        workbook,
        "records.xlsx",
        sheet_events={"First harvest": FIRST_EVENT, "Other harvest": None},
    )
    assert response.status_code == 200
    assert [record["plot_number"] for record in response.json()["records"]] == ["A-1"]
    assert response.json()["skipped_sheets"] == ["Other harvest"]


def test_xlsx_rejects_invalid_second_worksheet_without_saving_first(client, database):
    workbook = make_xlsx(
        [["plot_number"], ["A-1"]],
        second_sheet=[["plot_number", "dynamic_data"], ["B-1", "bad"]],
    )
    response = _upload(
        client,
        workbook,
        "records.xlsx",
        sheet_events={"First harvest": FIRST_EVENT, "Other harvest": SECOND_EVENT},
    )
    assert response.status_code == 400
    assert "Other harvest: Row 2" in response.json()["detail"]
    assert database.scalar(select(func.count()).select_from(HarvestRecord)) == 0


def test_xlsx_requires_a_mapping_for_each_worksheet(client):
    workbook = make_xlsx(
        [["plot_number"], ["A-1"]],
        second_sheet=[["plot_number"], ["B-1"]],
    )
    response = _upload(
        client,
        workbook,
        "records.xlsx",
        sheet_events={"First harvest": FIRST_EVENT},
    )
    assert response.status_code == 400
    assert response.json()["detail"] == "Choose an event or skip each worksheet"


def test_xlsx_summary_reports_zero_records_for_a_header_only_sheet(client):
    response = _upload(client, make_xlsx([["plot_number"]]), "records.xlsx")
    assert response.status_code == 200
    assert response.json() == {
        "records": [],
        "imported_sheets": [{"name": "First harvest", "record_count": 0}],
        "skipped_sheets": [],
        "created_events": [],
    }


def test_xlsx_worksheet_preview_lists_every_tab(client):
    workbook = make_xlsx(
        [["plot_number"], ["A-1"]],
        second_sheet=[["plot_number"], ["B-1"]],
    )
    response = client.post(
        "/api/v1/harvest-records/upload/worksheets",
        files={"file": ("records.xlsx", workbook, "application/octet-stream")},
    )
    assert response.status_code == 200
    assert [sheet["name"] for sheet in response.json()] == ["First harvest", "Other harvest"]


@pytest.mark.parametrize("rows, message", [
    ([], "header row"),
    ([["dynamic_data"], ["{}"]], "Missing required column: plot_number"),
    ([["plot_number", "plot_number"], ["A-1", "A-2"]], "plot_number appears twice with different values"),
    ([["plot_number", "dynamic_data"], ["A-1", "{}"], [], ["A-2", "bad"]], "Row 4"),
    ([["plot_number", "dynamic_data"], ["A-1", "[]"]], "Row 2"),
    ([["plot_number", "dynamic_data"], [None, '{"count": 1}']], "Row 2"),
    ([["plot_number", "dynamic_data"], ["A-1", '=CONCAT("{", "}")']], "replace formulas"),
    ([["plot_number", "dynamic_data"], ["A-1", "#DIV/0!"]], "fix Excel cell errors"),
])
def test_xlsx_rejects_invalid_rows_without_saving_partial_data(client, database, rows, message):
    response = _upload(client, make_xlsx(rows), "records.xlsx")
    assert response.status_code == 400
    assert message in response.json()["detail"]
    assert database.scalar(select(func.count()).select_from(HarvestRecord)) == 0


@pytest.mark.parametrize("content", [b"", b"not an Excel workbook", b"PK\x03\x04broken"])
def test_xlsx_rejects_corrupt_files(client, content):
    response = _upload(client, content, "records.xlsx")
    assert response.status_code == 400
    assert "valid, unencrypted" in response.json()["detail"]


def test_csv_still_accepts_a_utf8_bom(client):
    response = _upload(client, "\ufeffplot_number\nA-1\n".encode("utf-8"), "records.CSV")
    assert response.status_code == 200
    assert response.json()["records"][0]["plot_number"] == "A-1"


def test_csv_rejects_invalid_encoding(client):
    response = _upload(client, b"plot_number\n\xff\n")
    assert response.status_code == 400
    assert "UTF-8" in response.json()["detail"]


def test_csv_validation_does_not_save_partial_data(client, database):
    response = _upload(client, "plot_number,dynamic_data\nA-1,{}\nA-2,bad\n")
    assert response.status_code == 400
    assert database.scalar(select(func.count()).select_from(HarvestRecord)) == 0


def test_csv_upload_requires_an_existing_event(client):
    response = _upload(client, b"", event_id=999)
    assert response.status_code == 404
    assert response.json()["detail"] == "Harvest event not found"


def test_csv_saves_extra_columns_as_measurements(client, database):
    response = _upload(client, "plot_number, weight ,fruit_count\nA-1,12.5,14\n,,\nA-2,9.8\n")
    assert response.status_code == 200
    records = response.json()["records"]
    assert [record["dynamic_data"] for record in records] == [
        {"weight": 12.5, "fruit_count": 14},
        {"weight": 9.8, "fruit_count": None},
    ]
    saved = database.scalars(select(HarvestRecord).order_by(HarvestRecord.id)).all()
    assert saved[0].dynamic_data == {"weight": 12.5, "fruit_count": 14}


def test_xlsx_saves_extra_columns_as_measurements(client):
    workbook = make_xlsx([
        ["plot_number", "weight", "code", "ripe", "picked", "weighed_at", "note"],
        ["A-1", 12.5, "007", True, date(2026, 10, 23), datetime(2026, 10, 23, 14, 30), None],
    ])
    response = _upload(client, workbook, "records.xlsx")
    assert response.status_code == 200
    assert response.json()["records"][0]["dynamic_data"] == {
        "weight": 12.5,
        "code": "007",
        "ripe": True,
        "picked": "2026-10-23",
        "weighed_at": "2026-10-23 14:30:00",
        "note": None,
    }


@pytest.mark.parametrize("text, expected", [
    ("12", 12),
    ("12.0", 12),
    ("-0.5", -0.5),
    ("1e3", 1000),
    ("007", "007"),
    ("+5", "+5"),
    ("9007199254740991", 9007199254740991),
    ("9007199254740993", "9007199254740993"),
    ("1e999", "1e999"),
    ("true", True),
    ("TRUE", "TRUE"),
    ("N/A", "N/A"),
    ('"[1, 2]"', [1, 2]),
])
def test_csv_values_are_read_like_the_entry_form(client, text, expected):
    response = _upload(client, f"plot_number,value\nA-1,{text}\n")
    assert response.status_code == 200
    value = response.json()["records"][0]["dynamic_data"]["value"]
    assert value == expected
    assert type(value) is type(expected)


def test_upload_combines_columns_with_dynamic_data(client):
    response = _upload(client, 'plot_number,weight,dynamic_data\nA-1,12.5,"{""count"": 3}"\n')
    assert response.status_code == 200
    assert response.json()["records"][0]["dynamic_data"] == {"count": 3, "weight": 12.5}


@pytest.mark.parametrize("filename", ["records.csv", "records.xlsx"])
@pytest.mark.parametrize("rows, message", [
    ([["plot_number", "weight", "weight "], ["A-1", "1", "2"]], "Row 2: weight appears twice with different values"),
    ([["plot_number", "_source"], ["A-1", "x"]], "must not start with _: _source"),
    ([["plot_number", "weight"], ["A-1", "1"], ["A-2", "NaN"]], "Row 3: weight: NaN"),
    ([["plot_number", "weight"], ["A-1", "-Infinity"]], "Row 2: weight: -Infinity"),
    ([["plot_number", "sizes"], ["A-1", "[1, 2"]], "Row 2: sizes: lists and groups"),
    ([["plot_number", "sizes"], ["A-1", "[NaN]"]], "Row 2: sizes: NaN"),
    ([["plot_number", "dynamic_data"], ["A-1", '{"weight": NaN}']], "Row 2: NaN"),
    ([["plot_number", "weight", "dynamic_data"], ["A-1", "1", '{"weight": 2}']], "Row 2: weight is in both"),
    ([["plot_number", "weight"], ["", "12.5"]], "Row 2: plot_number is required"),
])
def test_upload_rejects_unclear_measurements_without_saving(client, database, filename, rows, message):
    if filename.endswith(".csv"):
        output = StringIO()
        csv.writer(output).writerows(rows)
        content = output.getvalue()
    else:
        content = make_xlsx(rows)
    response = _upload(client, content, filename)
    assert response.status_code == 400
    assert message in response.json()["detail"]
    assert database.scalar(select(func.count()).select_from(HarvestRecord)) == 0


def test_csv_accepts_sn_unnamed_columns_and_matching_repeats(client):
    response = _upload(client, "SN,weight,,SN\n1,12.5,4,1\n2,9.8,,\n3,,,\n,7,,\n")
    assert response.status_code == 200
    records = response.json()["records"]
    assert [record["plot_number"] for record in records] == ["1", "2", "Row 5"]
    assert records[0]["dynamic_data"] == {"weight": 12.5, "Column C": 4}


def _preview(client, rows):
    response = client.post(
        "/api/v1/harvest-records/upload/worksheets",
        files={"file": ("records.xlsx", make_xlsx(rows), "application/octet-stream")},
    )
    assert response.status_code == 200
    return response.json()[0]


def test_worksheet_preview_finds_locations_and_dates(client):
    sheet = _preview(client, [
        ["SN", "Genotypes", "Location", "Date of harvest"],
        [1, "G1", "High tunnel", date(2026, 7, 27)],
        [2, "G2", "High Tunnel ", "2026-07-28"],
        [3, "G3", None, None],
        [4, None, None, None],
    ])
    assert sheet == {
        "name": "First harvest",
        "plot_column": "SN",
        "field_names": ["High tunnel"],
        "harvest_dates": ["2026-07-27", "2026-07-28"],
        "rows_without_field": 1,
        "rows_without_date": 1,
    }


def test_worksheet_preview_reports_a_missing_plot_column(client):
    assert _preview(client, [["Date", "Sample"], ["x", "y"]])["plot_column"] is None


def test_xlsx_creates_missing_events_from_each_row(client, database):
    workbook = make_xlsx([
        ["SN", "Location", "Date of harvest", "weight"],
        [1, "High tunnel", date(2026, 7, 27), 5],
        [2, "High Tunnel ", date(2026, 7, 28), 6],
        [3, "lexington", date(2026, 10, 23), 7],
    ])
    response = _upload(client, workbook, "records.xlsx", sheet_events={"First harvest": {}})
    assert response.status_code == 200
    body = response.json()
    assert [(event["field_name"], event["harvest_date"]) for event in body["created_events"]] == [
        ("High tunnel", "2026-07-27"), ("High tunnel", "2026-07-28"),
    ]
    assert body["records"][2]["harvest_event_id"] == 1
    assert len({record["harvest_event_id"] for record in body["records"]}) == 3
    assert database.scalar(select(func.count()).select_from(Field)) == 2


def test_xlsx_uses_the_chosen_event_for_every_row(client):
    workbook = make_xlsx([["SN", "Location", "weight"], [1, "open field", 5], [2, None, 6]])
    response = _upload(client, workbook, "records.xlsx")
    assert response.status_code == 200
    assert [record["harvest_event_id"] for record in response.json()["records"]] == [1, 1]
    assert response.json()["created_events"] == []


@pytest.mark.parametrize("sheet_event, message", [
    ({"harvest_date": "2026-10-23"}, "First harvest: Row 2: no location"),
    ({"field_name": "New field"}, "First harvest: Row 2: no harvest date"),
    ({"field_name": "New field", "harvest_date": "Oct 23"}, "valid location and date"),
])
def test_xlsx_rejects_rows_without_an_event(client, database, sheet_event, message):
    workbook = make_xlsx([["SN", "weight"], [1, 5]])
    response = _upload(client, workbook, "records.xlsx", sheet_events={"First harvest": sheet_event})
    assert response.status_code == 400
    assert message in response.json()["detail"]
    assert database.scalar(select(func.count()).select_from(Field)) == 1


def test_xlsx_does_not_choose_between_events_on_the_same_day(client, database):
    database.add(HarvestEvent(id=3, field_id=1, harvest_date=date(2026, 10, 23), harvest_number=2))
    database.commit()
    workbook = make_xlsx([
        ["SN", "Location", "Date of harvest", "weight"],
        [1, "New field", date(2026, 7, 27), 5],
        [2, "Lexington", date(2026, 10, 23), 6],
    ])
    response = _upload(client, workbook, "records.xlsx", sheet_events={"First harvest": {}})
    assert response.status_code == 400
    assert "more than one harvest event" in response.json()["detail"]
    assert database.scalar(select(func.count()).select_from(Field)) == 1

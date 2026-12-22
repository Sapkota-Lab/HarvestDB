from datetime import date, datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, field_validator


class HarvestRecordCreate(BaseModel):
    plot_number: str = Field(min_length=1, max_length=64)
    dynamic_data: dict[str, Any] = Field(default_factory=dict)


class HarvestRecordUpdate(BaseModel):
    plot_number: str | None = Field(default=None, min_length=1, max_length=64)
    dynamic_data: dict[str, Any] | None = None

    @field_validator("dynamic_data", mode="before")
    @classmethod
    def dynamic_data_not_null(cls, value):
        if value is None:
            raise ValueError("dynamic_data cannot be null")
        return value


class HarvestRecordRead(HarvestRecordCreate):
    model_config = ConfigDict(from_attributes=True)

    id: int
    harvest_event_id: int
    created_at: datetime | None = None


class HarvestRecordQueryRead(HarvestRecordRead):
    field_name: str
    harvest_date: date


class ImportedSheet(BaseModel):
    name: str
    record_count: int


class CreatedEvent(BaseModel):
    id: int
    field_name: str
    harvest_date: date


class HarvestUploadRead(BaseModel):
    records: list[HarvestRecordRead]
    imported_sheets: list[ImportedSheet] = Field(default_factory=list)
    skipped_sheets: list[str] = Field(default_factory=list)
    created_events: list[CreatedEvent] = Field(default_factory=list)


class SheetEvent(BaseModel):
    field_name: str | None = Field(default=None, max_length=128)
    harvest_date: date | None = None


class WorksheetPreview(BaseModel):
    name: str
    plot_column: str | None = None
    field_names: list[str] = Field(default_factory=list)
    harvest_dates: list[date] = Field(default_factory=list)
    rows_without_field: int = 0
    rows_without_date: int = 0

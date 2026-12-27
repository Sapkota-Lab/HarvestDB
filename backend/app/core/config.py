from typing import Literal

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    app_name: str = "CropCapture API"
    app_env: Literal["development", "production"] = "development"
    api_v1_prefix: str = "/api/v1"
    allowed_origins: list[str] = ["http://localhost:5173", "http://127.0.0.1:5173"]
    testing_database_url: str = "postgresql+psycopg://myuser:testing_password@localhost:5432/testing_db"
    database_url: str = "postgresql+psycopg://postgres:postgres@localhost:5432/cropcapture"
    secret_key: str
    access_token_expire_minutes: int = 60
    max_image_bytes: int = 10 * 1024 * 1024
    max_harvest_upload_bytes: int = 10 * 1024 * 1024

    bird_api_key: str = ""
    email_alerts: bool = False
    alert_email_to: str = ""

    # Startup errors would otherwise print setting values, including passwords.
    model_config = SettingsConfigDict(
        env_file=".env", env_file_encoding="utf-8", hide_input_in_errors=True
    )

    @model_validator(mode="after")
    def check_alert_settings(self):
        if self.email_alerts and not (self.bird_api_key and self.alert_email_to):
            raise ValueError("EMAIL_ALERTS is on, so BIRD_API_KEY and ALERT_EMAIL_TO are required")
        return self


settings = Settings()

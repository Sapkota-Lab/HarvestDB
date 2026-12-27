from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    app_name: str = "CropCapture API"
    app_env: str = "development"
    api_v1_prefix: str = "/api/v1"
    testing_database_url: str = "postgresql+psycopg://myuser:testing_password@localhost:5432/testing_db"
    database_url: str = "postgresql+psycopg://postgres:postgres@localhost:5432/cropcapture"
    secret_key: str
    access_token_expire_minutes: int = 60
    max_image_bytes: int = 10 * 1024 * 1024
    max_harvest_upload_bytes: int = 10 * 1024 * 1024

    bird_api_key: str
    email_alerts: bool = False
    alert_email_to: str 

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8")



settings = Settings()

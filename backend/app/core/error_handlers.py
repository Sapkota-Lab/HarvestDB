from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from sqlalchemy.exc import OperationalError

from app.core.logging_config import log_error, logger


def _describe(request: Request, error: Exception) -> str:
    # The full error can include lab data or passwords, so only its type is emailed.
    return f"{type(error).__name__} during {request.method} {request.url.path}"


def handle_database_error(request: Request, error: OperationalError) -> JSONResponse:
    logger.error("Database error: %s", error.orig)
    log_error(f"Database problem: {_describe(request, error)}", critical=True)
    return JSONResponse(status_code=503, content={"detail": "The database is not available"})


def handle_unexpected_error(request: Request, error: Exception) -> JSONResponse:
    log_error(f"Unexpected server error: {_describe(request, error)}", critical=True)
    return JSONResponse(status_code=500, content={"detail": "Internal server error"})


def add_error_handlers(app: FastAPI) -> None:
    app.add_exception_handler(OperationalError, handle_database_error)
    app.add_exception_handler(Exception, handle_unexpected_error)

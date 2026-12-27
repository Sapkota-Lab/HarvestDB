from fastapi import Depends, FastAPI
from starlette.responses import RedirectResponse
from fastapi.middleware.cors import CORSMiddleware

from app.api.v1.endpoints import testing
from app.api.v1.router import api_router
from app.core.config import settings
from app.core.error_handlers import add_error_handlers
from app.core.security import get_current_user


def create_app() -> FastAPI:
    app = FastAPI(title=settings.app_name)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.allowed_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    add_error_handlers(app)
    app.include_router(api_router, prefix=settings.api_v1_prefix)
    if settings.app_env != "production":
        app.include_router(
            testing.router,
            prefix=settings.api_v1_prefix,
            tags=["testing"],
            dependencies=[Depends(get_current_user)],
        )
    return app

#This will redirct to the swagger docs page for faster testing in development
app = create_app()

@app.get("/", include_in_schema=False)
def root():
    return RedirectResponse(url = "/docs")

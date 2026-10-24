import logging

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.requests import Request

logger = logging.getLogger("ic_research")

app = FastAPI(title="IC Research API")

# The frontend (localhost:3000, or a container's published port) is always a
# different origin from this API (localhost:8000), so every browser request
# needs CORS headers or it's silently blocked client-side regardless of the
# response status. No credentials (cookies/auth) are used anywhere in this
# local-first, single-user app (constitution Principle V), so a permissive
# origin policy carries no real risk here.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    logger.exception("Unhandled error on %s %s", request.method, request.url.path)
    return JSONResponse(status_code=500, content={"error": "internal_error", "message": str(exc)})


from app.api import (  # noqa: E402  (after app/exception handler defined)
    articles,
    categories,
    chat,
    desk,
    documents,
    embedding_settings,
    imports,
    library,
    notes,
    paper_notes,
    projects,
    search,
    settings,
)

app.include_router(projects.router, prefix="/api/projects", tags=["projects"])
app.include_router(documents.router, prefix="/api/documents", tags=["documents"])
app.include_router(desk.router, prefix="/api", tags=["desk"])
# notes, chat, and articles define their own full paths (some under
# /projects/{id}/..., some under /notes|articles/{id}/...).
app.include_router(notes.router, prefix="/api", tags=["notes"])
app.include_router(chat.router, prefix="/api", tags=["chat"])
app.include_router(articles.router, prefix="/api", tags=["articles"])
app.include_router(settings.router, prefix="/api", tags=["settings"])
app.include_router(embedding_settings.router, prefix="/api", tags=["settings"])
app.include_router(search.router, prefix="/api", tags=["search"])
app.include_router(library.router, prefix="/api", tags=["library"])
app.include_router(categories.router, prefix="/api", tags=["library"])
app.include_router(paper_notes.router, prefix="/api", tags=["library"])
app.include_router(imports.router, prefix="/api", tags=["library"])

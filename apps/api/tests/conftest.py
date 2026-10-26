"""Shared test fixtures: an ASGI test client and an in-memory fake DB session,
so contract/integration tests never require a live Postgres (constitution
Principle VI — test the contract, not the infrastructure)."""
import os

# No test may reach a paid provider with the developer's real keys: blank
# them before anything reads settings. Environment variables beat the .env
# file, and an empty key reads as unset. Tests that need a key give their own.
for _key in (
    "OPENAI_API_KEY",
    "ANTHROPIC_API_KEY",
    "OPENROUTER_API_KEY",
    "GEMINI_API_KEY",
    "VOYAGE_API_KEY",
    "BEDROCK_API_KEY",
    "AWS_BEARER_TOKEN_BEDROCK",
):
    os.environ[_key] = ""

import uuid  # noqa: E402
from contextlib import asynccontextmanager  # noqa: E402
from datetime import datetime, timezone  # noqa: E402

import pytest  # noqa: E402
from httpx import ASGITransport, AsyncClient  # noqa: E402
from sqlalchemy import inspect as sa_inspect  # noqa: E402

from app.db.session import get_session, get_session_factory  # noqa: E402
from app.main import app  # noqa: E402
from app.providers.runtime import set_provider_runtime  # noqa: E402


def _pk_attr_name(cls) -> str:
    """Works for any single-column PK, whatever it's named (Note uses `id`,
    NoteProposal uses `note_id`) — avoids hardcoding `.id` everywhere below."""
    return sa_inspect(cls).primary_key[0].name


_TIMESTAMP_FIELDS = ("created_at", "updated_at")


@pytest.fixture(autouse=True)
def reset_provider_runtime():
    """Each test starts from .env only — a prior Settings PUT must not leak."""
    # set_provider_runtime() clears the model and embedding caches.
    set_provider_runtime(None)
    yield
    set_provider_runtime(None)


def _pk_names(cls) -> list[str]:
    return [column.name for column in sa_inspect(cls).primary_key]


class FakeAsyncSession:
    def __init__(self):
        self._objects: dict[tuple[type, object], object] = {}

    def _key(self, obj) -> tuple[type, object]:
        # A composite key (EmbeddingIndexDocument: index and paper) is its tuple.
        names = _pk_names(type(obj))
        values = tuple(getattr(obj, name) for name in names)
        return (type(obj), values[0] if len(values) == 1 else values)

    def add(self, obj):
        pk_name = _pk_attr_name(type(obj))
        if getattr(obj, pk_name, None) is None:
            setattr(obj, pk_name, uuid.uuid4())
        self._objects[self._key(obj)] = obj

    async def delete(self, obj):
        self._objects.pop(self._key(obj), None)

    async def commit(self):
        pass

    async def flush(self):
        pass

    async def rollback(self):
        pass

    async def refresh(self, obj):
        for field in _TIMESTAMP_FIELDS:
            if hasattr(obj, field) and getattr(obj, field, None) is None:
                setattr(obj, field, datetime.now(timezone.utc))

    async def get(self, model, pk):
        return self._objects.get((model, pk))

    async def execute(self, stmt):
        # Filters by the queried entity type (from the unexecuted Select object,
        # no DB needed) so e.g. a ChatTurn query doesn't also return Documents.
        # WHERE clauses beyond that aren't emulated — tests needing real
        # filtering (e.g. cross-document isolation) exercise the retrieval
        # layer directly instead of going through this fake session.
        try:
            entity = stmt.column_descriptions[0]["entity"]
        except (AttributeError, IndexError, KeyError):
            entity = None
        items = [obj for obj in self._objects.values() if entity is None or isinstance(obj, entity)]
        return _FakeResult(items)


@pytest.fixture(autouse=True)
def isolated_data_dirs(monkeypatch, tmp_path):
    """Point every folder the app writes files to at this test's temporary
    directory. The real ones (apps/api/data/...) are mounted into the API
    container, so a test writing there mixes fixtures in with real papers;
    tests used to leave an upload folder or two behind on every run."""
    from app.api import chat as chat_module
    from app.api import documents as documents_module
    from app.ingestion import job as job_module

    monkeypatch.setattr(documents_module, "_ORIGINALS_DIR", tmp_path / "documents")
    monkeypatch.setattr(job_module, "_DOCUMENTS_DIR", tmp_path / "documents")
    monkeypatch.setattr(chat_module, "CHAT_IMAGES_DIR", tmp_path / "chat_images")
    # An import's uploaded PDFs (specs/015-reference-manager-import).
    from app.imports import files as import_files_module

    monkeypatch.setattr(import_files_module, "IMPORTS_DIR", tmp_path / "imports")
    return tmp_path


@pytest.fixture(autouse=True)
def vector_deletions(monkeypatch):
    """Every module that removes a paper's vectors gets this recorder instead
    of the real call, so no test reaches the real vector store when papers are
    deleted. Returns the list of document ids whose vectors were removed."""
    from app.api import documents as documents_module
    from app.ingestion import job as job_module

    # Deleting a project no longer deletes its papers (specs/014-paper-library).
    deleted: list = []
    for module in (documents_module, job_module):
        monkeypatch.setattr(module, "delete_document_points", deleted.append)
    return deleted


class _FakeResult:
    def __init__(self, items):
        self._items = items

    def scalars(self):
        return _FakeScalars(self._items)


class _FakeScalars:
    def __init__(self, items):
        self._items = items

    def all(self):
        return self._items

    def first(self):
        return self._items[0] if self._items else None


@pytest.fixture
def fake_session():
    return FakeAsyncSession()


@pytest.fixture
async def client(fake_session):
    async def override_get_session():
        yield fake_session

    @asynccontextmanager
    async def fake_session_scope():
        yield fake_session

    app.dependency_overrides[get_session] = override_get_session
    # Work after the response (a background lookup) opens sessions of its
    # own: those must be the fake one too, never the real database.
    app.dependency_overrides[get_session_factory] = lambda: fake_session_scope
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        yield ac
    app.dependency_overrides.pop(get_session, None)
    app.dependency_overrides.pop(get_session_factory, None)


@pytest.fixture(autouse=True)
def fresh_lookup_state():
    """The background lookup's cooldown and running set are per process;
    each test starts with none."""
    from app.articles import details_lookup

    details_lookup._last_tried.clear()
    details_lookup._running.clear()
    yield
    details_lookup._last_tried.clear()
    details_lookup._running.clear()

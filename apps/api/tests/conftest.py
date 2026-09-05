"""Shared test fixtures: an ASGI test client and an in-memory fake DB session,
so contract/integration tests never require a live Postgres (constitution
Principle VI — test the contract, not the infrastructure)."""
import uuid
from datetime import datetime, timezone

import pytest
from httpx import ASGITransport, AsyncClient

from app.db.session import get_session
from app.main import app


class FakeAsyncSession:
    def __init__(self):
        self._objects: dict[uuid.UUID, object] = {}

    def add(self, obj):
        if getattr(obj, "id", None) is None:
            obj.id = uuid.uuid4()
        self._objects[obj.id] = obj

    async def commit(self):
        pass

    async def refresh(self, obj):
        if getattr(obj, "created_at", None) is None:
            obj.created_at = datetime.now(timezone.utc)

    async def get(self, model, pk):
        return self._objects.get(pk)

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


@pytest.fixture
def fake_session():
    return FakeAsyncSession()


@pytest.fixture
async def client(fake_session):
    async def override_get_session():
        yield fake_session

    app.dependency_overrides[get_session] = override_get_session
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        yield ac
    app.dependency_overrides.pop(get_session, None)

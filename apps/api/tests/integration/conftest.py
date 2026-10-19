import pytest

from tests.integration.index_fakes import install_world


@pytest.fixture
def world(monkeypatch):
    """An in-memory Qdrant, fake embedding models, and a runtime with keys."""
    return install_world(monkeypatch)

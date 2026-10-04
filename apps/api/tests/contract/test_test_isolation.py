"""Guards the test suite's own isolation: uploads made by tests land in the
test's temporary folder, never in apps/api/data/, which the API container
shares with the real app (tests/conftest.py, `isolated_data_dirs`)."""

import io
from pathlib import Path

from tests.factories import make_project

REAL_DATA = Path("data").resolve()


async def test_an_upload_in_a_test_lands_in_the_temporary_folder(
    client, fake_session, monkeypatch, tmp_path
):
    # tmp_path, not the isolated_data_dirs fixture: requesting the fixture by
    # name would apply it even if it stopped being autouse, hiding the very
    # regression this guards against. It's the same per-test folder.
    from app.api import chat as chat_module
    from app.api import documents as documents_module
    from app.ingestion import job as job_module

    async def no_enqueue(*args, **kwargs):
        return None

    monkeypatch.setattr(documents_module, "enqueue_ingestion_job", no_enqueue)
    for folder in (
        documents_module._ORIGINALS_DIR,
        job_module._DOCUMENTS_DIR,
        chat_module.CHAT_IMAGES_DIR,
    ):
        assert folder.resolve().is_relative_to(tmp_path.resolve())
        assert not folder.resolve().is_relative_to(REAL_DATA)

    project = make_project(fake_session)
    files = {"file": ("paper.pdf", io.BytesIO(b"%PDF-1.4 isolation check"), "application/pdf")}
    response = await client.post(f"/api/projects/{project.id}/documents", files=files)

    assert response.status_code == 201
    stored = list((tmp_path / "documents").glob("*/original.pdf"))
    assert [path.read_bytes() for path in stored] == [b"%PDF-1.4 isolation check"]

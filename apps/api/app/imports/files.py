"""Where an import's uploaded PDFs wait until they're added, and queueing the
import (specs/015-reference-manager-import, plan.md decisions 7 and 8)."""

import shutil
import uuid
from pathlib import Path

from app.db.redis import get_arq_pool

# Relative to the working directory, as data/documents is. Tests point it
# at a temporary folder (tests/conftest.py).
IMPORTS_DIR = Path("data/imports")


def entry_file(import_id: uuid.UUID, entry_id: uuid.UUID) -> Path:
    """An entry's uploaded PDF: stored under its ID, never its export path."""
    return IMPORTS_DIR / str(import_id) / f"{entry_id}.pdf"


def remove_import_files(import_id: uuid.UUID) -> None:
    shutil.rmtree(IMPORTS_DIR / str(import_id), ignore_errors=True)


async def enqueue_import(import_id: uuid.UUID) -> None:
    # One job per import: queueing it again while it's queued does nothing.
    pool = await get_arq_pool()
    await pool.enqueue_job("run_import", str(import_id), _job_id=f"import:{import_id}")

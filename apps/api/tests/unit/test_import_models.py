"""The import tables' models and factory (specs/015-reference-manager-import, T002)."""

from app.models.library_import import (
    EntryOutcome,
    EntryPlan,
    ImportStatus,
    LibraryImport,
    LibraryImportEntry,
)
from tests.factories import make_import


async def test_an_import_and_its_entries_are_made_in_file_order(fake_session):
    library_import, entries = make_import(
        fake_session,
        [{"title": "Attention Is All You Need"}, {"plan": EntryPlan.FIND_ONLINE.value}],
    )

    assert await fake_session.get(LibraryImport, library_import.id) is library_import
    assert library_import.status == ImportStatus.SUMMARISED
    assert [e.position for e in entries] == [0, 1]
    assert all(e.import_id == library_import.id for e in entries)
    assert entries[0].title == "Attention Is All You Need"
    assert entries[1].plan == EntryPlan.FIND_ONLINE
    assert {e.outcome for e in entries} == {EntryOutcome.PENDING}
    assert await fake_session.get(LibraryImportEntry, entries[1].id) is entries[1]


def test_plans_and_outcomes_are_stored_as_plain_strings():
    # Stored as String columns: the values are what the API and the web read.
    assert EntryPlan.MATCHES_LIBRARY == "matches_library"
    assert EntryOutcome.NOT_STARTED == "not_started"
    assert ImportStatus.CANCELLED.value == "cancelled"

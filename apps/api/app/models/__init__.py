"""Importing this package registers every model with Base.metadata — required
for Alembic's --autogenerate to see the full current schema, and for anything
that needs all tables created (e.g. a test DB). Import app.models, not an
individual model module, wherever the full table set must be known."""
from app.models.article import Article
from app.models.base import Base
from app.models.chat_turn import ChatTurn
from app.models.chunk_ref import ChunkRef
from app.models.document import Document
from app.models.evaluation_report import EvaluationReport
from app.models.note import Note
from app.models.note_proposal import NoteProposal
from app.models.provider_settings import ProviderSettings

__all__ = [
    "Article",
    "Base",
    "ChatTurn",
    "ChunkRef",
    "Document",
    "EvaluationReport",
    "Note",
    "NoteProposal",
    "ProviderSettings",
]

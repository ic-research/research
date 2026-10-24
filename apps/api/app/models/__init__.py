"""Importing this package registers every model with Base.metadata — required
for Alembic's --autogenerate to see the full current schema, and for anything
that needs all tables created (e.g. a test DB). Import app.models, not an
individual model module, wherever the full table set must be known."""
from app.models.article import Article
from app.models.article_proposal import ArticleProposal
from app.models.base import Base
from app.models.category import Category, PaperCategory
from app.models.chat_turn import ChatTurn
from app.models.chunk_ref import ChunkRef
from app.models.document import Document
from app.models.embedding_index import EmbeddingIndex, EmbeddingIndexDocument
from app.models.evaluation_report import EvaluationReport
from app.models.library_import import LibraryImport, LibraryImportEntry
from app.models.note import Note
from app.models.note_proposal import NoteProposal
from app.models.paper_note import PaperNote
from app.models.pdf_highlight import PdfHighlight
from app.models.project import Project
from app.models.project_paper import ProjectPaper
from app.models.provider_settings import ProviderSettings
from app.models.source_excerpt import SourceExcerpt

__all__ = [
    "Article",
    "ArticleProposal",
    "Base",
    "Category",
    "ChatTurn",
    "ChunkRef",
    "Document",
    "EmbeddingIndex",
    "EmbeddingIndexDocument",
    "EvaluationReport",
    "LibraryImport",
    "LibraryImportEntry",
    "Note",
    "NoteProposal",
    "PaperCategory",
    "PaperNote",
    "PdfHighlight",
    "Project",
    "ProjectPaper",
    "ProviderSettings",
    "SourceExcerpt",
]

import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Text, func
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base


class EvaluationReport(Base):
    """The article's single evaluation report, if any (FR-006-FR-011).

    article_id is both the PK and FK (1:0..1 with Article, mirroring
    NoteProposal's pattern) — but unlike NoteProposal, this row is NOT
    deleted when the article changes; only a new evaluate call overwrites
    it. `evaluated_article_version` snapshots Article.updated_at at
    evaluation time so staleness can be computed at read time (research.md
    §2) instead of stored as its own flag that could drift.
    """

    __tablename__ = "evaluation_report"

    article_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("article.id"), primary_key=True
    )
    coverage_gaps: Mapped[list[str]] = mapped_column(JSONB, nullable=False, default=list)
    unsupported_claims: Mapped[list[str]] = mapped_column(JSONB, nullable=False, default=list)
    # Factual claims whose sentence carries no citation (specs/007, FR-008) —
    # the model picks the claims, app.articles.citations.uncited_claims
    # decides which lack a citation.
    uncited_claims: Mapped[list[str]] = mapped_column(JSONB, nullable=False, default=list)
    overall_assessment: Mapped[str] = mapped_column(Text, nullable=False)
    evaluated_article_version: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

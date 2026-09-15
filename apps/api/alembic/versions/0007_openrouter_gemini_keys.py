"""Add OpenRouter and Gemini API key columns to provider_settings.

Revision ID: 0007
Revises: 0006
Create Date: 2026-09-14

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0007"
down_revision: Union[str, None] = "0006"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("provider_settings", sa.Column("openrouter_api_key", sa.Text(), nullable=True))
    op.add_column("provider_settings", sa.Column("gemini_api_key", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("provider_settings", "gemini_api_key")
    op.drop_column("provider_settings", "openrouter_api_key")

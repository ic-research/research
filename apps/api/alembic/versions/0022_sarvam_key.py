"""A Sarvam API key saved in Settings (specs/016-sarvam-models).

Revision ID: 0022
Revises: 0021
Create Date: 2026-12-04

"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0022"
down_revision: Union[str, None] = "0021"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("provider_settings", sa.Column("sarvam_api_key", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("provider_settings", "sarvam_api_key")

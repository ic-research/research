"""chat_turn image columns

Revision ID: 0004
Revises: 0003
Create Date: 2026-09-09

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0004"
down_revision: Union[str, None] = "0003"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("chat_turn", sa.Column("image_path", sa.String(), nullable=True))
    op.add_column("chat_turn", sa.Column("image_media_type", sa.String(), nullable=True))


def downgrade() -> None:
    op.drop_column("chat_turn", "image_media_type")
    op.drop_column("chat_turn", "image_path")

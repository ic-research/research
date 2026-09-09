"""chat_turn images json

Revision ID: 0005
Revises: 0004
Create Date: 2026-09-09

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision: str = "0005"
down_revision: Union[str, None] = "0004"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "chat_turn",
        sa.Column(
            "images",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
    )
    op.execute(
        """
        UPDATE chat_turn
        SET images = jsonb_build_array(
            jsonb_build_object('path', image_path, 'media_type', COALESCE(image_media_type, 'image/png'))
        )
        WHERE image_path IS NOT NULL
        """
    )
    op.drop_column("chat_turn", "image_media_type")
    op.drop_column("chat_turn", "image_path")


def downgrade() -> None:
    op.add_column("chat_turn", sa.Column("image_path", sa.String(), nullable=True))
    op.add_column("chat_turn", sa.Column("image_media_type", sa.String(), nullable=True))
    op.execute(
        """
        UPDATE chat_turn
        SET
            image_path = images->0->>'path',
            image_media_type = images->0->>'media_type'
        WHERE jsonb_array_length(images) > 0
        """
    )
    op.drop_column("chat_turn", "images")

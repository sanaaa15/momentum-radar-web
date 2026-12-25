from alembic import op
import sqlalchemy as sa

revision = "0005_broker"
down_revision = "0004_paper"


def upgrade():
    op.create_table("broker_connections",
        sa.Column("user_id", sa.Uuid, sa.ForeignKey("users.id"), primary_key=True),
        sa.Column("ciphertext", sa.LargeBinary, nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False))


def downgrade():
    op.drop_table("broker_connections")

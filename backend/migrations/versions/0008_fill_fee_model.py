from alembic import op
import sqlalchemy as sa

revision = "0008_fill_fee_model"
down_revision = "0007_paper_reason"


def upgrade():
    op.add_column("paper_fills", sa.Column("fee_model", sa.String(64), nullable=True))


def downgrade():
    op.drop_column("paper_fills", "fee_model")

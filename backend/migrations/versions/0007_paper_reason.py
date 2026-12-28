from alembic import op
import sqlalchemy as sa

revision = "0007_paper_reason"
down_revision = "0006_replay"

def upgrade():
    op.add_column("paper_trades", sa.Column("reason", sa.String(128), nullable=True))

def downgrade():
    op.drop_column("paper_trades", "reason")

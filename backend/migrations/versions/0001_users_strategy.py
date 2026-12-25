"""Create users and versioned strategy configuration tables."""

from alembic import op
import sqlalchemy as sa

revision = "0001_users_strategy"
down_revision = None
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "users",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("auth_identity", sa.String(255), nullable=False, unique=True),
        sa.Column("timezone", sa.String(64), nullable=False, server_default="Asia/Kolkata"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    op.create_table(
        "strategy_configs",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("parameters", sa.JSON(), nullable=False),
        sa.Column("status", sa.String(16), nullable=False, server_default="draft"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("user_id", "version", name="uq_strategy_user_version"),
        sa.CheckConstraint("version > 0", name="ck_strategy_version_positive"),
        sa.CheckConstraint("status IN ('draft', 'active', 'retired')", name="ck_strategy_status"),
    )
    op.create_index("uq_strategy_active_user", "strategy_configs", ["user_id"], unique=True,
                    postgresql_where=sa.text("status = 'active'"),
                    sqlite_where=sa.text("status = 'active'"))


def downgrade():
    op.drop_index("uq_strategy_active_user", table_name="strategy_configs")
    op.drop_table("strategy_configs")
    op.drop_table("users")

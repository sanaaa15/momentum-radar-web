"""Create persistent simulated accounts, trades, and fills."""

from alembic import op
import sqlalchemy as sa

revision = "0004_paper"
down_revision = "0003_push"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "paper_accounts",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("starting_capital", sa.Numeric(20, 4), nullable=False),
        sa.Column("cash", sa.Numeric(20, 4), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("id", "user_id", name="uq_paper_account_id_user"),
        sa.CheckConstraint("cash >= 0 AND starting_capital > 0", name="ck_paper_account_cash"),
    )
    op.create_table(
        "paper_trades",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("account_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("alert_id", sa.Uuid(), nullable=False),
        sa.Column("instrument_key", sa.String(255), nullable=False),
        sa.Column("status", sa.String(16), nullable=False, server_default="pending"),
        sa.Column("quantity", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("cost_basis", sa.Numeric(20, 4), nullable=False, server_default="0"),
        sa.Column("realized_pnl", sa.Numeric(20, 4), nullable=False, server_default="0"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.ForeignKeyConstraint(["account_id", "user_id"], ["paper_accounts.id", "paper_accounts.user_id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["alert_id", "user_id"], ["alerts.id", "alerts.user_id"], ondelete="RESTRICT"),
        sa.UniqueConstraint("id", "account_id", name="uq_paper_trade_id_account"),
        sa.CheckConstraint("quantity >= 0 AND cost_basis >= 0", name="ck_paper_trade_position"),
        sa.CheckConstraint("status IN ('pending', 'open', 'closed', 'rejected')", name="ck_paper_trade_status"),
    )
    op.create_index("ix_paper_trade_account_status", "paper_trades", ["account_id", "status"])
    op.create_table(
        "paper_fills",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("account_id", sa.Uuid(), nullable=False),
        sa.Column("trade_id", sa.Uuid(), nullable=False),
        sa.Column("event_id", sa.Uuid(), nullable=False),
        sa.Column("side", sa.String(4), nullable=False),
        sa.Column("quantity", sa.Integer(), nullable=False),
        sa.Column("price", sa.Numeric(20, 4), nullable=False),
        sa.Column("fees", sa.Numeric(20, 4), nullable=False),
        sa.Column("filled_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["trade_id", "account_id"], ["paper_trades.id", "paper_trades.account_id"], ondelete="RESTRICT"),
        sa.UniqueConstraint("account_id", "event_id", name="uq_paper_fill_account_event"),
        sa.CheckConstraint("side IN ('BUY', 'SELL')", name="ck_paper_fill_side"),
        sa.CheckConstraint("quantity > 0 AND price > 0 AND fees >= 0", name="ck_paper_fill_values"),
    )


def downgrade():
    op.drop_table("paper_fills")
    op.drop_index("ix_paper_trade_account_status", table_name="paper_trades")
    op.drop_table("paper_trades")
    op.drop_table("paper_accounts")

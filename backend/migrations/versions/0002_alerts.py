"""Create user-scoped alerts, snapshots and decisions."""

from alembic import op
import sqlalchemy as sa

revision = "0002_alerts"
down_revision = "0001_users_strategy"
branch_labels = None
depends_on = None


def upgrade():
    op.create_index("uq_strategy_id_user", "strategy_configs", ["id", "user_id"], unique=True)
    op.create_table(
        "alerts",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("strategy_id", sa.Uuid(), nullable=False),
        sa.Column("instrument_key", sa.String(255), nullable=False),
        sa.Column("dedup_key", sa.String(255), nullable=False),
        sa.Column("direction", sa.String(4), nullable=False),
        sa.Column("status", sa.String(16), nullable=False, server_default="active"),
        sa.Column("triggered_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("entry_low", sa.Numeric(18, 4), nullable=False),
        sa.Column("entry_high", sa.Numeric(18, 4), nullable=False),
        sa.Column("entry_reference", sa.Numeric(18, 4), nullable=False),
        sa.Column("stop", sa.Numeric(18, 4), nullable=False),
        sa.Column("target", sa.Numeric(18, 4), nullable=False),
        sa.Column("lot_size", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(["strategy_id", "user_id"], ["strategy_configs.id", "strategy_configs.user_id"], ondelete="RESTRICT"),
        sa.UniqueConstraint("user_id", "dedup_key", name="uq_alert_user_dedup"),
        sa.UniqueConstraint("id", "user_id", name="uq_alert_id_user"),
        sa.CheckConstraint("direction IN ('CALL', 'PUT')", name="ck_alert_direction"),
        sa.CheckConstraint("status IN ('active', 'expired', 'invalidated')", name="ck_alert_status"),
        sa.CheckConstraint("lot_size > 0", name="ck_alert_lot_size"),
        sa.CheckConstraint("stop > 0 AND stop < entry_reference AND entry_reference < target", name="ck_alert_risk"),
        sa.CheckConstraint("entry_low > 0 AND entry_low <= entry_reference AND entry_reference <= entry_high", name="ck_alert_entry_zone"),
        sa.CheckConstraint("expires_at > triggered_at", name="ck_alert_expiry"),
    )
    op.create_index("ix_alert_user_triggered", "alerts", ["user_id", "triggered_at"])
    op.create_table(
        "alert_snapshots",
        sa.Column("alert_id", sa.Uuid(), sa.ForeignKey("alerts.id", ondelete="RESTRICT"), primary_key=True),
        sa.Column("market_conditions", sa.JSON(), nullable=False),
    )
    dialect = op.get_context().dialect.name
    if dialect == "postgresql":
        op.execute("CREATE FUNCTION prevent_alert_snapshot_update() RETURNS trigger LANGUAGE plpgsql AS $$ "
                   "BEGIN RAISE EXCEPTION 'alert snapshots are immutable'; END; $$")
        op.execute("CREATE TRIGGER alert_snapshot_no_update BEFORE UPDATE OR DELETE ON alert_snapshots "
                   "FOR EACH ROW EXECUTE FUNCTION prevent_alert_snapshot_update()")
    elif dialect == "sqlite":
        op.execute("CREATE TRIGGER alert_snapshot_no_update BEFORE UPDATE ON alert_snapshots "
                   "BEGIN SELECT RAISE(ABORT, 'alert snapshots are immutable'); END")
        op.execute("CREATE TRIGGER alert_snapshot_no_delete BEFORE DELETE ON alert_snapshots "
                   "BEGIN SELECT RAISE(ABORT, 'alert snapshots are immutable'); END")
    else:
        raise RuntimeError("Alert snapshot immutability requires PostgreSQL or SQLite")
    op.create_table(
        "alert_actions",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("alert_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("action", sa.String(16), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.ForeignKeyConstraint(["alert_id", "user_id"], ["alerts.id", "alerts.user_id"], ondelete="RESTRICT"),
        sa.UniqueConstraint("alert_id", "user_id", name="uq_alert_action_user"),
        sa.CheckConstraint("action IN ('took_trade', 'skip')", name="ck_alert_action"),
    )


def downgrade():
    op.drop_table("alert_actions")
    op.drop_table("alert_snapshots")
    if op.get_context().dialect.name == "postgresql":
        op.execute("DROP FUNCTION prevent_alert_snapshot_update()")
    op.drop_index("ix_alert_user_triggered", table_name="alerts")
    op.drop_table("alerts")
    op.drop_index("uq_strategy_id_user", table_name="strategy_configs")

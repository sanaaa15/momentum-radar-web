"""Store user-scoped browser subscriptions and delivery outbox rows."""

from alembic import op
import sqlalchemy as sa

revision = "0003_push"
down_revision = "0002_alerts"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "notification_subscriptions",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("endpoint", sa.String(2048), nullable=False),
        sa.Column("p256dh", sa.String(255), nullable=False),
        sa.Column("auth", sa.String(255), nullable=False),
        sa.Column("status", sa.String(16), nullable=False, server_default="active"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("id", "user_id", name="uq_subscription_id_user"),
        sa.UniqueConstraint("endpoint", name="uq_subscription_endpoint"),
        sa.CheckConstraint("status IN ('active', 'inactive')", name="ck_subscription_status"),
    )
    op.create_table(
        "notification_deliveries",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("subscription_id", sa.Uuid(), nullable=False),
        sa.Column("alert_id", sa.Uuid(), nullable=False),
        sa.Column("event_id", sa.Uuid(), nullable=False),
        sa.Column("status", sa.String(16), nullable=False, server_default="pending"),
        sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("next_retry_at", sa.DateTime(timezone=True)),
        sa.Column("sent_at", sa.DateTime(timezone=True)),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.ForeignKeyConstraint(["subscription_id", "user_id"], ["notification_subscriptions.id", "notification_subscriptions.user_id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["alert_id", "user_id"], ["alerts.id", "alerts.user_id"], ondelete="RESTRICT"),
        sa.UniqueConstraint("event_id", "subscription_id", name="uq_delivery_event_subscription"),
        sa.CheckConstraint("attempts >= 0", name="ck_delivery_attempts"),
        sa.CheckConstraint("status IN ('pending', 'sent', 'failed', 'expired')", name="ck_delivery_status"),
    )
    op.create_index("ix_delivery_status_retry", "notification_deliveries", ["status", "next_retry_at"])


def downgrade():
    op.drop_index("ix_delivery_status_retry", table_name="notification_deliveries")
    op.drop_table("notification_deliveries")
    op.drop_table("notification_subscriptions")

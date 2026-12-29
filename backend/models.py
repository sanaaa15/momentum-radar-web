"""Initial persistence models. API authentication and trading are not wired yet."""

import uuid
from datetime import datetime
from decimal import Decimal

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, ForeignKeyConstraint, Index, Integer, JSON, Numeric, String, UniqueConstraint, Uuid, func, text
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    pass


class User(Base):
    __tablename__ = "users"
    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    auth_identity: Mapped[str] = mapped_column(String(255), unique=True, nullable=False)
    timezone: Mapped[str] = mapped_column(String(64), nullable=False, server_default="Asia/Kolkata")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())


class StrategyConfig(Base):
    __tablename__ = "strategy_configs"
    __table_args__ = (
        UniqueConstraint("user_id", "version", name="uq_strategy_user_version"),
        CheckConstraint("version > 0", name="ck_strategy_version_positive"),
        CheckConstraint("status IN ('draft', 'active', 'retired')", name="ck_strategy_status"),
        Index("uq_strategy_active_user", "user_id", unique=True,
              postgresql_where=text("status = 'active'"), sqlite_where=text("status = 'active'")),
        Index("uq_strategy_id_user", "id", "user_id", unique=True),
    )
    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="RESTRICT"), nullable=False)
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    parameters: Mapped[dict] = mapped_column(JSON, nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, server_default="draft")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())


class Alert(Base):
    __tablename__ = "alerts"
    __table_args__ = (
        ForeignKeyConstraint(["strategy_id", "user_id"], ["strategy_configs.id", "strategy_configs.user_id"], ondelete="RESTRICT"),
        UniqueConstraint("user_id", "dedup_key", name="uq_alert_user_dedup"),
        UniqueConstraint("id", "user_id", name="uq_alert_id_user"),
        CheckConstraint("direction IN ('CALL', 'PUT')", name="ck_alert_direction"),
        CheckConstraint("status IN ('active', 'expired', 'invalidated')", name="ck_alert_status"),
        CheckConstraint("lot_size > 0", name="ck_alert_lot_size"),
        CheckConstraint("stop > 0 AND stop < entry_reference AND entry_reference < target", name="ck_alert_risk"),
        CheckConstraint("entry_low > 0 AND entry_low <= entry_reference AND entry_reference <= entry_high", name="ck_alert_entry_zone"),
        CheckConstraint("expires_at > triggered_at", name="ck_alert_expiry"),
        Index("ix_alert_user_triggered", "user_id", "triggered_at"),
    )
    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False)
    strategy_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False)
    instrument_key: Mapped[str] = mapped_column(String(255), nullable=False)
    dedup_key: Mapped[str] = mapped_column(String(255), nullable=False)
    direction: Mapped[str] = mapped_column(String(4), nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, server_default="active")
    triggered_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    entry_low: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    entry_high: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    entry_reference: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    stop: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    target: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    lot_size: Mapped[int] = mapped_column(Integer, nullable=False)


class AlertSnapshot(Base):
    __tablename__ = "alert_snapshots"
    alert_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("alerts.id", ondelete="RESTRICT"), primary_key=True)
    market_conditions: Mapped[dict] = mapped_column(JSON, nullable=False)


class AlertAction(Base):
    __tablename__ = "alert_actions"
    __table_args__ = (
        ForeignKeyConstraint(["alert_id", "user_id"], ["alerts.id", "alerts.user_id"], ondelete="RESTRICT"),
        UniqueConstraint("alert_id", "user_id", name="uq_alert_action_user"),
        CheckConstraint("action IN ('took_trade', 'skip')", name="ck_alert_action"),
    )
    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    alert_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False)
    user_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False)
    action: Mapped[str] = mapped_column(String(16), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())


class PushSubscription(Base):
    __tablename__ = "notification_subscriptions"
    __table_args__ = (
        UniqueConstraint("id", "user_id", name="uq_subscription_id_user"),
        UniqueConstraint("endpoint", name="uq_subscription_endpoint"),
    )
    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="RESTRICT"), nullable=False)
    endpoint: Mapped[str] = mapped_column(String(2048), nullable=False)
    p256dh: Mapped[str] = mapped_column(String(255), nullable=False)
    auth: Mapped[str] = mapped_column(String(255), nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, server_default="active")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
    __table_args__ += (CheckConstraint("status IN ('active', 'inactive')", name="ck_subscription_status"),)


class NotificationDelivery(Base):
    __tablename__ = "notification_deliveries"
    __table_args__ = (
        ForeignKeyConstraint(["subscription_id", "user_id"], ["notification_subscriptions.id", "notification_subscriptions.user_id"], ondelete="RESTRICT"),
        ForeignKeyConstraint(["alert_id", "user_id"], ["alerts.id", "alerts.user_id"], ondelete="RESTRICT"),
        UniqueConstraint("event_id", "subscription_id", name="uq_delivery_event_subscription"),
        CheckConstraint("attempts >= 0", name="ck_delivery_attempts"),
        CheckConstraint("status IN ('pending', 'sent', 'failed', 'expired')", name="ck_delivery_status"),
        Index("ix_delivery_status_retry", "status", "next_retry_at"),
    )
    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False)
    subscription_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False)
    alert_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False)
    event_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, server_default="pending")
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, server_default="0")
    next_retry_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())


class PaperAccount(Base):
    __tablename__ = "paper_accounts"
    __table_args__ = (
        UniqueConstraint("id", "user_id", name="uq_paper_account_id_user"),
        CheckConstraint("cash >= 0 AND starting_capital > 0", name="ck_paper_account_cash"),
    )
    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="RESTRICT"), nullable=False)
    starting_capital: Mapped[Decimal] = mapped_column(Numeric(20, 4), nullable=False)
    cash: Mapped[Decimal] = mapped_column(Numeric(20, 4), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())


class PaperTrade(Base):
    __tablename__ = "paper_trades"
    __table_args__ = (
        ForeignKeyConstraint(["account_id", "user_id"], ["paper_accounts.id", "paper_accounts.user_id"], ondelete="RESTRICT"),
        ForeignKeyConstraint(["alert_id", "user_id"], ["alerts.id", "alerts.user_id"], ondelete="RESTRICT"),
        UniqueConstraint("id", "account_id", name="uq_paper_trade_id_account"),
        CheckConstraint("quantity >= 0 AND cost_basis >= 0", name="ck_paper_trade_position"),
        CheckConstraint("status IN ('pending', 'open', 'closed', 'rejected')", name="ck_paper_trade_status"),
        Index("ix_paper_trade_account_status", "account_id", "status"),
    )
    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    account_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False)
    user_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False)
    alert_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False)
    instrument_key: Mapped[str] = mapped_column(String(255), nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, server_default="pending")
    reason: Mapped[str | None] = mapped_column(String(128), nullable=True)
    quantity: Mapped[int] = mapped_column(Integer, nullable=False, server_default="0")
    cost_basis: Mapped[Decimal] = mapped_column(Numeric(20, 4), nullable=False, server_default="0")
    realized_pnl: Mapped[Decimal] = mapped_column(Numeric(20, 4), nullable=False, server_default="0")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())


class PaperFill(Base):
    __tablename__ = "paper_fills"
    __table_args__ = (
        ForeignKeyConstraint(["trade_id", "account_id"], ["paper_trades.id", "paper_trades.account_id"], ondelete="RESTRICT"),
        UniqueConstraint("account_id", "event_id", name="uq_paper_fill_account_event"),
        CheckConstraint("side IN ('BUY', 'SELL')", name="ck_paper_fill_side"),
        CheckConstraint("quantity > 0 AND price > 0 AND fees >= 0", name="ck_paper_fill_values"),
    )
    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    account_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False)
    trade_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False)
    event_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False)
    side: Mapped[str] = mapped_column(String(4), nullable=False)
    quantity: Mapped[int] = mapped_column(Integer, nullable=False)
    price: Mapped[Decimal] = mapped_column(Numeric(20, 4), nullable=False)
    fees: Mapped[Decimal] = mapped_column(Numeric(20, 4), nullable=False)
    fee_model: Mapped[str | None] = mapped_column(String(64), nullable=True)
    filled_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

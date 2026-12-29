"""Versioned strategy drafts and explicit activation; no signal execution."""

import uuid
from dataclasses import dataclass
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from backend.models import StrategyConfig, User


@dataclass(frozen=True, slots=True)
class StrategyParameters:
    timeframe_minutes: int
    ema_fast: int
    ema_slow: int
    rvol_threshold: Decimal
    risk_percent: Decimal
    exit_style: str
    vwap_required: bool = True
    breakout_required: bool = True

    def as_json(self) -> dict:
        ints = (self.timeframe_minutes, self.ema_fast, self.ema_slow)
        if any(type(value) is not int for value in ints):
            raise ValueError("Timeframe and EMA lengths must be integers")
        if self.timeframe_minutes not in (1, 3, 5) or not 0 < self.ema_fast < self.ema_slow <= 500:
            raise ValueError("Invalid timeframe or EMA lengths")
        if not all(isinstance(value, Decimal) and value.is_finite()
                   for value in (self.rvol_threshold, self.risk_percent)):
            raise ValueError("Risk and RVOL must be finite decimals")
        if self.rvol_threshold <= 0 or not Decimal(0) < self.risk_percent <= Decimal(100):
            raise ValueError("Risk and RVOL must be positive; risk cannot exceed 100 percent")
        if self.exit_style not in ("fixed", "trailing"):
            raise ValueError("Invalid exit style")
        if type(self.vwap_required) is not bool or type(self.breakout_required) is not bool:
            raise ValueError("Rules must be booleans")
        return {"timeframe_minutes": self.timeframe_minutes, "ema_fast": self.ema_fast,
                "ema_slow": self.ema_slow, "rvol_threshold": str(self.rvol_threshold),
                "risk_percent": str(self.risk_percent), "exit_style": self.exit_style,
                "vwap_required": self.vwap_required, "breakout_required": self.breakout_required}


def _lock_user(session: Session, user_id: uuid.UUID) -> None:
    if session.scalar(select(User.id).where(User.id == user_id).with_for_update()) is None:
        raise LookupError("User not found")


def create_draft(session: Session, user_id: uuid.UUID, params: StrategyParameters) -> StrategyConfig:
    values = params.as_json()
    _lock_user(session, user_id)
    latest = session.scalar(select(func.max(StrategyConfig.version)).where(StrategyConfig.user_id == user_id)) or 0
    config = StrategyConfig(id=uuid.uuid4(), user_id=user_id, version=latest + 1,
                            parameters=values, status="draft")
    session.add(config)
    session.flush()
    return config


def activate(session: Session, user_id: uuid.UUID, config_id: uuid.UUID) -> StrategyConfig:
    """Explicitly activate a user's draft; never called by replay automatically."""
    _lock_user(session, user_id)
    config = session.scalar(select(StrategyConfig).where(StrategyConfig.id == config_id,
                                                          StrategyConfig.user_id == user_id))
    if config is None:
        raise LookupError("Configuration not found")
    if config.status == "active":
        return config
    if config.status != "draft":
        raise ValueError("Only draft configurations can be activated")
    if config.parameters.get("exit_style") == "trailing":
        raise ValueError("Trailing stops are not supported by the live paper worker")
    previous = session.scalar(select(StrategyConfig).where(StrategyConfig.user_id == user_id,
                                                            StrategyConfig.status == "active"))
    if previous is not None:
        previous.status = "retired"
        session.flush()
    config.status = "active"
    session.flush()
    return config

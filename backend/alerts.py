"""Database operations for alerts; callers own authentication and transactions."""

import json
import uuid
from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.models import Alert, AlertAction, AlertSnapshot


@dataclass(frozen=True, slots=True)
class AlertInput:
    user_id: uuid.UUID
    strategy_id: uuid.UUID
    instrument_key: str
    dedup_key: str
    direction: str
    triggered_at: datetime
    expires_at: datetime
    entry_low: Decimal
    entry_high: Decimal
    entry_reference: Decimal
    stop: Decimal
    target: Decimal
    lot_size: int
    market_conditions: dict


def create_alert(session: Session, data: AlertInput) -> Alert:
    """Stage an alert and its snapshot atomically in the caller's transaction."""
    if any(value.tzinfo is None or value.utcoffset() is None
           for value in (data.triggered_at, data.expires_at)):
        raise ValueError("Alert timestamps must be timezone-aware")
    if not data.instrument_key.strip() or not data.dedup_key.strip():
        raise ValueError("Instrument and deduplication key are required")
    if not isinstance(data.market_conditions, dict):
        raise ValueError("Market conditions must be an object")
    # Copy and validate JSON at creation so later mutation by the caller cannot
    # alter the historical snapshot before the transaction is flushed.
    snapshot = json.loads(json.dumps(data.market_conditions, allow_nan=False))
    alert = Alert(id=uuid.uuid4(), user_id=data.user_id, strategy_id=data.strategy_id,
                  instrument_key=data.instrument_key, dedup_key=data.dedup_key,
                  direction=data.direction, triggered_at=data.triggered_at,
                  expires_at=data.expires_at, entry_low=data.entry_low,
                  entry_high=data.entry_high, entry_reference=data.entry_reference,
                  stop=data.stop, target=data.target, lot_size=data.lot_size)
    session.add(alert)
    session.flush()
    session.add(AlertSnapshot(alert_id=alert.id, market_conditions=snapshot))
    session.flush()
    return alert


def find_alert(session: Session, user_id: uuid.UUID, alert_id: uuid.UUID) -> Alert | None:
    return session.scalar(select(Alert).where(Alert.id == alert_id, Alert.user_id == user_id))


def record_action(session: Session, user_id: uuid.UUID, alert_id: uuid.UUID, action: str) -> AlertAction:
    """Record a decision; this operation never places an order."""
    if action not in {"took_trade", "skip"}:
        raise ValueError("Invalid alert action")
    if find_alert(session, user_id, alert_id) is None:
        raise LookupError("Alert not found")
    existing = session.scalar(select(AlertAction).where(AlertAction.alert_id == alert_id,
                                                         AlertAction.user_id == user_id))
    if existing is not None:
        existing.action = action
        return existing
    result = AlertAction(id=uuid.uuid4(), alert_id=alert_id, user_id=user_id, action=action)
    session.add(result)
    session.flush()
    return result

"""Persist already-simulated paper fills and their ledger effects atomically."""

import uuid
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from backend.models import Alert, PaperAccount, PaperFill, PaperTrade
from backend.paper_ledger import Fill, Ledger, Position, apply_fill

SCALE = Decimal("0.0001")


def _utc(value: datetime) -> datetime:
    # SQLite drops timezone information; stored values are UTC by contract.
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def record_fill(session: Session, *, user_id: uuid.UUID, account_id: uuid.UUID,
                trade_id: uuid.UUID, event_id: uuid.UUID, fill: Fill,
                filled_at: datetime, fee_model: str | None = None) -> PaperFill:
    """Record one fill in the caller's transaction; no broker API is called.

    This is accounting only. The caller must verify current quotes, liquidity,
    trading session, slippage, sizing and charges before calling it.
    """
    if filled_at.tzinfo is None or filled_at.utcoffset() is None:
        raise ValueError("Fill timestamp must be timezone-aware")
    filled_at = filled_at.astimezone(timezone.utc)
    try:
        if any(not isinstance(value, Decimal) or not value.is_finite() or value != value.quantize(SCALE)
               for value in (fill.price, fill.fees)):
            raise ValueError("Price and fees must have at most four decimal places")
    except InvalidOperation as error:
        raise ValueError("Invalid price or fees") from error
    account = session.scalar(select(PaperAccount).where(PaperAccount.id == account_id,
                                                        PaperAccount.user_id == user_id).with_for_update())
    if account is None:
        raise LookupError("Paper account not found")
    existing = session.scalar(select(PaperFill).where(PaperFill.account_id == account_id,
                                                       PaperFill.event_id == event_id))
    if existing is not None:
        if (existing.trade_id, existing.side, existing.quantity, existing.price, existing.fees, _utc(existing.filled_at), existing.fee_model) != (
                trade_id, fill.side, fill.quantity, fill.price, fill.fees, _utc(filled_at), fee_model):
            raise ValueError("Fill event conflicts with an existing event")
        return existing
    trade = session.scalar(select(PaperTrade).where(PaperTrade.id == trade_id,
                                                    PaperTrade.account_id == account_id,
                                                    PaperTrade.user_id == user_id).with_for_update())
    if trade is None:
        raise LookupError("Paper trade not found")
    alert = session.scalar(select(Alert).where(Alert.id == trade.alert_id, Alert.user_id == user_id))
    if alert is None or alert.instrument_key != trade.instrument_key:
        raise ValueError("Trade instrument does not match its alert")
    if trade.status not in ("pending", "open") or (fill.side == "SELL" and trade.status != "open"):
        raise ValueError("Trade cannot accept this fill")
    latest = session.scalar(select(func.max(PaperFill.filled_at)).where(PaperFill.trade_id == trade_id))
    if latest is not None and _utc(filled_at) < _utc(latest):
        raise ValueError("Fill is older than the latest recorded fill")
    before = Ledger(account.cash, Position(trade.quantity, trade.cost_basis), trade.realized_pnl)
    after = apply_fill(before, fill)
    account.cash = after.cash
    trade.quantity = after.position.quantity
    trade.cost_basis = after.position.cost_basis
    trade.realized_pnl = after.realized_pnl
    trade.status = "open" if after.position.quantity else "closed"
    row = PaperFill(id=uuid.uuid4(), account_id=account_id, trade_id=trade_id, fee_model=fee_model,
                    event_id=event_id, side=fill.side, quantity=fill.quantity,
                    price=fill.price, fees=fill.fees, filled_at=filled_at)
    session.add(row)
    session.flush()
    return row

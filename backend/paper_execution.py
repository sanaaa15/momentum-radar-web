"""Explicit, quote-based fill estimates for paper trading only."""

from dataclasses import dataclass
from datetime import datetime, timedelta
from decimal import Decimal
from typing import Callable, Literal

from backend.paper_ledger import Fill


@dataclass(frozen=True, slots=True)
class Book:
    instrument_key: str
    bid: Decimal
    ask: Decimal
    bid_quantity: int
    ask_quantity: int
    quoted_at: datetime
    received_at: datetime


@dataclass(frozen=True, slots=True)
class ExecutionAssumptions:
    tick_size: Decimal
    slippage_ticks: int
    fixed_fee: Decimal
    fee_per_unit: Decimal
    max_quote_age: timedelta
    fee_estimator: Callable[[str, Decimal, int], Decimal] | None = None


@dataclass(frozen=True, slots=True)
class Estimate:
    fill: Fill | None
    requested_quantity: int
    reason: str


def estimate_fill(*, instrument_key: str, side: Literal["BUY", "SELL"], requested_quantity: int,
                  lot_size: int, cash: Decimal, owned_quantity: int,
                  book: Book, now: datetime, assumptions: ExecutionAssumptions) -> Estimate:
    """Estimate a fill from a fresh top-of-book snapshot and explicit costs.

    This never places an order. Fees are an assumed model supplied by the caller,
    not a representation of the broker's actual charge schedule.
    """
    def reject(reason: str) -> Estimate:
        return Estimate(None, requested_quantity, reason)

    integer_values = (requested_quantity, lot_size, owned_quantity, book.bid_quantity,
                      book.ask_quantity, assumptions.slippage_ticks)
    if (any(type(value) is not int for value in integer_values) or requested_quantity <= 0
            or lot_size <= 0 or requested_quantity % lot_size or owned_quantity < 0
            or book.bid_quantity < 0 or book.ask_quantity < 0 or assumptions.slippage_ticks < 0):
        raise ValueError("Invalid quantity or lot size")
    values = (cash, book.bid, book.ask, assumptions.tick_size, assumptions.fixed_fee, assumptions.fee_per_unit)
    if not all(isinstance(value, Decimal) and value.is_finite() for value in values):
        raise ValueError("Prices and fees must be finite decimals")
    if (cash < 0 or assumptions.tick_size <= 0 or assumptions.fixed_fee < 0
            or assumptions.fee_per_unit < 0 or assumptions.max_quote_age <= timedelta(0)):
        raise ValueError("Invalid execution assumptions")
    if side not in ("BUY", "SELL"):
        raise ValueError("Invalid side")
    if not instrument_key or instrument_key != book.instrument_key:
        return reject("wrong_instrument")
    times = (now, book.quoted_at, book.received_at)
    if any(value.tzinfo is None or value.utcoffset() is None for value in times):
        raise ValueError("Quote times must be timezone-aware")
    if not now - assumptions.max_quote_age <= book.quoted_at <= book.received_at <= now:
        return reject("stale_quote")
    if book.bid <= 0 or book.ask <= 0 or book.bid > book.ask:
        return reject("invalid_book")
    if book.bid % assumptions.tick_size or book.ask % assumptions.tick_size:
        return reject("off_tick_book")
    slippage = assumptions.tick_size * assumptions.slippage_ticks
    price = book.ask + slippage if side == "BUY" else book.bid - slippage
    if price <= 0:
        return reject("invalid_execution_price")
    depth = book.ask_quantity if side == "BUY" else book.bid_quantity
    quantity = min(requested_quantity, depth)
    if side == "BUY":
        budget = max(Decimal(0), cash - assumptions.fixed_fee)
        quantity = min(quantity, int(budget // (price + assumptions.fee_per_unit)))
    else:
        quantity = min(quantity, owned_quantity)
    quantity = (quantity // lot_size) * lot_size
    if quantity == 0:
        return reject("insufficient_cash_or_liquidity" if side == "BUY" else "insufficient_position_or_liquidity")
    def fee_for(units: int) -> Decimal:
        value = (assumptions.fee_estimator(side, price, units) if assumptions.fee_estimator
                 else assumptions.fixed_fee + assumptions.fee_per_unit * units)
        if not isinstance(value, Decimal) or not value.is_finite() or value < 0:
            raise ValueError("Invalid estimated fee")
        return value
    if side == "BUY" and assumptions.fee_estimator:
        low, high = 0, quantity // lot_size
        while low < high:
            middle = (low + high + 1) // 2
            units = middle * lot_size
            if price * units + fee_for(units) <= cash:
                low = middle
            else:
                high = middle - 1
        quantity = low * lot_size
        if not quantity:
            return reject("insufficient_cash_or_liquidity")
    fees = fee_for(quantity)
    if side == "SELL" and cash + price * quantity < fees:
        return reject("insufficient_cash_for_fees")
    fill = Fill(side, quantity, price, fees)
    return Estimate(fill, requested_quantity, "filled" if quantity == requested_quantity else "partial")

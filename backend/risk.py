"""Risk estimates for purchased option contracts; no order execution."""

from dataclasses import dataclass
from decimal import Decimal


@dataclass(frozen=True, slots=True)
class LotRisk:
    capital: Decimal
    estimated_loss: Decimal
    estimated_profit: Decimal
    reward_to_risk: Decimal


def calculate_lot_risk(
    entry: Decimal, stop: Decimal, target: Decimal, lot_size: int
) -> LotRisk:
    """Estimate pre-cost risk from a signal's reference entry and actual lot size.

    These estimates do not guarantee fills or bound losses. Prices must already
    be valid exchange tick prices; the caller is responsible for tick rounding.
    """
    if not all(isinstance(value, Decimal) and value.is_finite() for value in (entry, stop, target)):
        raise ValueError("Prices must be finite Decimal values")
    if isinstance(lot_size, bool) or not isinstance(lot_size, int) or lot_size <= 0:
        raise ValueError("Lot size must be a positive integer")
    if not Decimal(0) < stop < entry < target:
        raise ValueError("Prices must satisfy 0 < stop < entry < target")

    loss = (entry - stop) * lot_size
    profit = (target - entry) * lot_size
    return LotRisk(entry * lot_size, loss, profit, profit / loss)

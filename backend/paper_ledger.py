"""Pure paper-fill accounting. No broker calls or order placement."""

from dataclasses import dataclass
from decimal import Decimal, ROUND_HALF_EVEN
from typing import Literal


@dataclass(frozen=True, slots=True)
class Position:
    quantity: int = 0
    cost_basis: Decimal = Decimal(0)


@dataclass(frozen=True, slots=True)
class Ledger:
    cash: Decimal
    position: Position = Position()
    realized_pnl: Decimal = Decimal(0)


@dataclass(frozen=True, slots=True)
class Fill:
    side: Literal["BUY", "SELL"]
    quantity: int
    price: Decimal
    fees: Decimal


def apply_fill(ledger: Ledger, fill: Fill) -> Ledger:
    """Apply an already-simulated fill and its explicit charges to a ledger.

    Quote freshness, liquidity, lot sizes and fee calculation belong to the
    execution model. This function does not assume an order was fillable.
    """
    numbers = (ledger.cash, ledger.position.cost_basis, ledger.realized_pnl,
               fill.price, fill.fees)
    if not all(isinstance(n, Decimal) and n.is_finite() for n in numbers):
        raise ValueError("Amounts must be finite Decimal values")
    if (isinstance(fill.quantity, bool) or not isinstance(fill.quantity, int)
            or fill.quantity <= 0 or fill.price <= 0 or fill.fees < 0):
        raise ValueError("Invalid fill")
    position = ledger.position
    if (isinstance(position.quantity, bool) or not isinstance(position.quantity, int)
            or position.quantity < 0 or position.cost_basis < 0 or ledger.cash < 0
            or (position.quantity == 0 and position.cost_basis != 0)):
        raise ValueError("Invalid ledger")
    notional = fill.price * fill.quantity
    if fill.side == "BUY":
        debit = notional + fill.fees
        if debit > ledger.cash:
            raise ValueError("Insufficient paper cash")
        return Ledger(ledger.cash - debit,
                      Position(position.quantity + fill.quantity, position.cost_basis + debit),
                      ledger.realized_pnl)
    if fill.side != "SELL" or fill.quantity > position.quantity:
        raise ValueError("Invalid sale")
    proceeds = notional - fill.fees
    if ledger.cash + proceeds < 0:
        raise ValueError("Insufficient cash for sale fees")
    # A full sale consumes all remaining basis, avoiding residual rounding.
    basis = (position.cost_basis if fill.quantity == position.quantity else
             (position.cost_basis * fill.quantity / position.quantity).quantize(
                 Decimal("0.0001"), rounding=ROUND_HALF_EVEN))
    remaining = Position(position.quantity - fill.quantity, position.cost_basis - basis)
    return Ledger(ledger.cash + proceeds, remaining,
                  ledger.realized_pnl + proceeds - basis)

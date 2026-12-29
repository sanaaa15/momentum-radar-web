"""Estimated order fees for NSE equity options, for paper trading only.

Rates reflect Upstox's published 2026 schedule. These are estimates, not broker
contract-note charges. Exchange transaction charges include IPFT.
"""
from decimal import Decimal, ROUND_HALF_UP

D = Decimal


def nse_options_2026(side: str, price: Decimal, quantity: int) -> Decimal:
    if side not in ("BUY", "SELL") or not isinstance(price, Decimal) or not price.is_finite() or price <= 0:
        raise ValueError("Invalid side or price")
    if type(quantity) is not int or quantity <= 0:
        raise ValueError("Invalid quantity")
    turnover = price * quantity
    brokerage = D("20")
    exchange = turnover * D("0.0003553")
    sebi = turnover * D("0.000001")
    gst = (brokerage + exchange) * D("0.18")
    tax = turnover * (D("0.00003") if side == "BUY" else D("0.0015"))
    return (brokerage + exchange + sebi + gst + tax).quantize(D("0.01"), rounding=ROUND_HALF_UP)

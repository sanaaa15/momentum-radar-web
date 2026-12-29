"""Shared configuration for the loopback-only paper setup."""
import os


def configure():
    os.environ.update(PAPER_CAPITAL="100000", MAX_LOTS="1", FEE_PER_FILL="20", SLIPPAGE_TICKS="1")
    os.environ["PAPER_FEE_MODEL"] = "nse_options_2026_estimate"

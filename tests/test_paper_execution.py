import unittest
from dataclasses import replace
from datetime import datetime, timedelta, timezone
from decimal import Decimal as D

from backend.paper_execution import Book, ExecutionAssumptions, estimate_fill
from backend.paper_costs import nse_options_2026


class PaperExecutionTests(unittest.TestCase):
    def setUp(self):
        self.now = datetime(2026, 1, 1, tzinfo=timezone.utc)
        self.book = Book("option", D("100.00"), D("100.05"), 20, 15,
                         self.now - timedelta(seconds=1), self.now)
        self.assumptions = ExecutionAssumptions(D("0.05"), 1, D("2"), D("0.10"), timedelta(seconds=3))

    def estimate(self, **overrides):
        values = dict(instrument_key="option", side="BUY", requested_quantity=20, lot_size=5, cash=D("2000"),
                      owned_quantity=0, book=self.book, now=self.now, assumptions=self.assumptions)
        values.update(overrides)
        return estimate_fill(**values)

    def test_buy_uses_ask_slippage_and_available_depth(self):
        result = self.estimate()
        self.assertEqual(result.reason, "partial")
        self.assertEqual((result.fill.quantity, result.fill.price, result.fill.fees), (15, D("100.10"), D("3.50")))

    def test_sell_uses_bid_and_is_limited_by_owned_quantity(self):
        result = self.estimate(side="SELL", owned_quantity=10)
        self.assertEqual(result.reason, "partial")
        self.assertEqual((result.fill.quantity, result.fill.price), (10, D("99.95")))

    def test_stale_future_and_invalid_books_fail_closed(self):
        for book, reason in [
            (replace(self.book, quoted_at=self.now-timedelta(seconds=4)), "stale_quote"),
            (replace(self.book, received_at=self.now+timedelta(seconds=1)), "stale_quote"),
            (replace(self.book, bid=D("101")), "invalid_book"),
            (replace(self.book, bid=D("100.01")), "off_tick_book"),
        ]:
            with self.subTest(reason=reason):
                result = self.estimate(book=book)
                self.assertIsNone(result.fill)
                self.assertEqual(result.reason, reason)

    def test_cash_and_liquidity_bound_fill(self):
        self.assertIsNone(self.estimate(cash=D("100")).fill)
        self.assertIsNone(self.estimate(book=replace(self.book, ask_quantity=4)).fill)
        self.assertEqual(self.estimate(instrument_key="other").reason, "wrong_instrument")
        self.assertEqual(self.estimate(cash=D("600")).fill.quantity, 5)

    def test_estimated_statutory_fees_are_included_in_cash_sizing(self):
        model=replace(self.assumptions, fixed_fee=D("20"), fee_per_unit=D("0"), fee_estimator=nse_options_2026)
        result=self.estimate(cash=D("1005"),assumptions=model)
        self.assertEqual(result.fill.quantity,5)
        self.assertEqual(result.fill.fees,nse_options_2026("BUY",result.fill.price,5))
        self.assertLessEqual(result.fill.quantity*result.fill.price+result.fill.fees,D("1005"))

    def test_requires_aware_timestamps_and_explicit_valid_assumptions(self):
        with self.assertRaises(ValueError):
            self.estimate(now=self.now.replace(tzinfo=None))
        with self.assertRaises(ValueError):
            self.estimate(assumptions=replace(self.assumptions, fee_per_unit=D("NaN")))


if __name__ == "__main__":
    unittest.main()

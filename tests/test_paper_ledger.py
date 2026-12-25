import unittest
from decimal import Decimal as D

from backend.paper_ledger import Fill, Ledger, Position, apply_fill


class PaperLedgerTests(unittest.TestCase):
    def test_partial_and_final_fills_reconcile_cash_and_profit(self):
        ledger = Ledger(D("1000"))
        ledger = apply_fill(ledger, Fill("BUY", 10, D("20"), D("5")))
        self.assertEqual(ledger.cash, D("795"))
        ledger = apply_fill(ledger, Fill("SELL", 4, D("25"), D("2")))
        self.assertEqual(ledger.cash, D("893"))
        self.assertEqual(ledger.position, Position(6, D("123")))
        self.assertEqual(ledger.realized_pnl, D("16"))
        ledger = apply_fill(ledger, Fill("SELL", 6, D("21"), D("1")))
        self.assertEqual(ledger.cash, D("1018"))
        self.assertEqual(ledger.position, Position())
        self.assertEqual(ledger.realized_pnl, D("18"))

    def test_cannot_spend_unavailable_cash_or_sell_unowned_contracts(self):
        with self.assertRaises(ValueError):
            apply_fill(Ledger(D("100")), Fill("BUY", 2, D("50"), D("1")))
        with self.assertRaises(ValueError):
            apply_fill(Ledger(D("100")), Fill("SELL", 1, D("50"), D("0")))

    def test_fractional_cost_basis_leaves_no_residual_after_final_sale(self):
        ledger = apply_fill(Ledger(D("100")), Fill("BUY", 3, D("10"), D("1")))
        for _ in range(3):
            ledger = apply_fill(ledger, Fill("SELL", 1, D("12"), D("0")))
        self.assertEqual(ledger.position, Position())
        self.assertEqual(ledger.cash, D("105"))
        self.assertEqual(ledger.realized_pnl, D("5"))

    def test_invalid_fill_does_not_change_immutable_ledger(self):
        ledger = Ledger(D("100"))
        with self.assertRaises(ValueError):
            apply_fill(ledger, Fill("BUY", 1, D("NaN"), D("0")))
        self.assertEqual(ledger, Ledger(D("100")))


if __name__ == "__main__":
    unittest.main()

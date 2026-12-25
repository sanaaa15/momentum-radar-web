import unittest
from decimal import Decimal

from backend.risk import calculate_lot_risk


class LotRiskTests(unittest.TestCase):
    def test_prd_example_uses_actual_lot_size(self):
        result = calculate_lot_risk(Decimal("191"), Decimal("174"), Decimal("224"), 75)
        self.assertEqual(result.capital, Decimal("14325"))
        self.assertEqual(result.estimated_loss, Decimal("1275"))
        self.assertEqual(result.estimated_profit, Decimal("2475"))
        self.assertEqual(result.reward_to_risk, Decimal(33) / Decimal(17))

    def test_fractional_premiums_keep_decimal_precision(self):
        result = calculate_lot_risk(Decimal("0.30"), Decimal("0.20"), Decimal("0.50"), 25)
        self.assertEqual(result.capital, Decimal("7.50"))
        self.assertEqual(result.estimated_loss, Decimal("2.50"))
        self.assertEqual(result.estimated_profit, Decimal("5.00"))
        self.assertEqual(result.reward_to_risk, Decimal("2"))

    def test_invalid_prices_and_lot_sizes_fail_closed(self):
        for entry, stop, target, lot in [
            ("191", "191", "224", 75), ("191", "174", "191", 75),
            ("191", "0", "224", 75), ("NaN", "174", "224", 75),
            ("Infinity", "174", "224", 75), ("191", "174", "224", 0),
            ("191", "174", "224", True),
        ]:
            with self.subTest(entry=entry, stop=stop, target=target, lot=lot):
                with self.assertRaises(ValueError):
                    calculate_lot_risk(Decimal(entry), Decimal(stop), Decimal(target), lot)

    def test_binary_float_is_not_accepted_for_money(self):
        with self.assertRaises(ValueError):
            calculate_lot_risk(191.0, Decimal("174"), Decimal("224"), 75)


if __name__ == "__main__":
    unittest.main()

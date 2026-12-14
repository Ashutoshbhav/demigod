import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from cart import discount, subtotal, tax, total  # noqa: E402
from shipping import shipping_cost  # noqa: E402


class CartTests(unittest.TestCase):
    def test_subtotal(self):
        items = [{"price_cents": 1000, "qty": 2}, {"price_cents": 250, "qty": 4}]
        self.assertEqual(subtotal(items), 3000)

    def test_discount_rounds_down(self):
        self.assertEqual(discount(999, 15), 149)

    def test_tax_rounds_down(self):
        self.assertEqual(tax(1999), 159)

    def test_total_without_discount(self):
        items = [{"price_cents": 1000, "qty": 2}]
        self.assertEqual(total(items), 2000 + 160 + 499)

    def test_total_taxes_the_discounted_amount(self):
        items = [{"price_cents": 2000, "qty": 3}]
        # 6000 - 600 = 5400, tax on 5400 is 432, free shipping
        self.assertEqual(total(items, 10), 5400 + 432)

    def test_free_shipping_at_exactly_the_minimum(self):
        self.assertEqual(shipping_cost(5000), 0)

    def test_flat_fee_just_below_the_minimum(self):
        self.assertEqual(shipping_cost(4999), 499)


if __name__ == "__main__":
    unittest.main()

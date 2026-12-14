"""Tiny cart maths. All money is integer cents."""
from shipping import shipping_cost

TAX_RATE_PERCENT = 8


def subtotal(items):
    """Sum of price times quantity for every line."""
    return sum(i["price_cents"] * i["qty"] for i in items)


def discount(sub, percent):
    """Discount in cents, rounded down."""
    return sub * percent // 100


def tax(amount):
    """Tax in cents on an amount, rounded down."""
    return amount * TAX_RATE_PERCENT // 100


def total(items, discount_percent=0):
    """Final price: discounted goods plus tax plus shipping."""
    sub = subtotal(items)
    disc = discount(sub, discount_percent)
    taxable = sub
    after_discount = sub - disc
    return after_discount + tax(taxable) + shipping_cost(after_discount)

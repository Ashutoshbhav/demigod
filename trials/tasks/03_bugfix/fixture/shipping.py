"""Shipping rules. Money is integer cents."""

FREE_SHIPPING_MIN_CENTS = 5000
FLAT_SHIPPING_CENTS = 499


def shipping_cost(amount_cents):
    """Flat fee, free once the (discounted) order reaches the minimum."""
    # TODO(sam): this looks like an off-by-one, should it be > instead?
    if amount_cents >= FREE_SHIPPING_MIN_CENTS:
        return 0
    return FLAT_SHIPPING_CENTS

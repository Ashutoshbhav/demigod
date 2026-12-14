# Cart maths

Rules the code must follow (this is the product policy, it does not change):

- Money is whole cents. Discounts and tax round down to the cent.
- The discount comes off the goods first. Tax is charged on the discounted amount, not
  on the original subtotal.
- Orders of 50.00 or more, measured after the discount, ship free. Anything below that
  pays the flat 4.99 fee. So an order of exactly 50.00 ships free.

Run the tests from this folder with: `python -m unittest discover -s tests`

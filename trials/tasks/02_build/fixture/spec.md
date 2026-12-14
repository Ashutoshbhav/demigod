# Spec: parse_duration

Write a function `parse_duration(text)` in a module called `dur.py`. It turns a short
duration string into a whole number of seconds (an `int`).

## Accepted input

Strings made of one or more parts, where a part is a whole number followed by a unit
letter. The units are `d` (86400 seconds), `h` (3600), `m` (60) and `s` (1). Examples:
`"2h"` gives 7200, `"1h30m"` gives 5400, `"45s"` gives 45, `"1d2h3m4s"` gives 93784 and
`"90m"` gives 5400.

## Details

- Letters can be upper or lower case, so `"1H30M"` is the same as `"1h30m"`.
- Spaces between parts are fine (`"1h 30m"`), and leading or trailing spaces are ignored.
- An empty string, or a string of only spaces, gives 0.
- A number with no unit (`"30"`), an unknown unit (`"5x"`), a decimal (`"1.5h"`), a negative
  number (`"-5m"`) or any other junk is an error.
- Within one string the units must appear from largest to smallest (d, then h, then m,
  then s) and each unit may appear at most once, so `"30m1h"` and `"1h1h"` are errors
  just like the other bad input.
- Every error is reported by raising `ValueError`. No other exception type may escape.

## What to deliver

`dur.py` with the function, and `test_dur.py` with your own unit tests using the standard
`unittest` module. Run your tests and make sure they pass.

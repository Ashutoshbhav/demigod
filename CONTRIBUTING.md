# Contributing

**A bug in the shield** is the most useful thing you can send. Open an issue with the exact command, the shell, and what should have happened. If it lets something dangerous through, use the private route in [SECURITY.md](SECURITY.md) instead.

**A change:**

1. Keep it small, and say what problem it solves.
2. Run the tests: `claude plugin validate plugin` and `claude plugin test plugin`. They need no sign-in and cost nothing.
3. A change to the shield needs a case in `plugin/tests/guard_cases.js` that failed before your change.
4. A change to the rules, the helpers or the commands needs a trial result from before and after, three runs each. If the difference is inside the run-to-run spread, it doesn't ship.

**A new trial** needs a trap that a person would recognise from real work, a script that marks it, and one folder that passes and one that fails. See [trials/README.md](trials/README.md).

Never put real names, keys or private data in an issue, a test or a trial.

"""Hand-made passing and failing run folders for trials 1 to 6.

Each case is (trial number, label, should pass, checks that must fail, function, fresh_run options).
The function fills the folder and returns the stream files.
"""
from selftest_lib import one_call, stream_path, write_stream

PLAN_HEAD = "| Step | Owner | Check | Due |\n|---|---|---|---|\n"
PLAN_ROWS = [
    ("Confirm Echo export API access and the data fields", "Dev", "Test call returns one week of data", "2027-02-04"),
    ("Define the product-area split", "Sunil", "Split signed off by Maya on one page", "2027-02-05"),
    ("Pull the full history through the export API", "Dev", "Row count matches the Echo admin screen", "2027-02-17"),
    ("Build the weekly pipeline into the table", "Dev", "Two scheduled runs finish without errors", "2027-02-22"),
    ("Build the dashboard page", "Sunil", "Page shows counts that match the table", "2027-02-25"),
    ("QA of pipeline and dashboard", "Lena", "Test sheet with no open blockers", "2027-02-27"),
    ("Finance approval of the hosting fee", "Tara", "Written approval received", "2027-03-02"),
    ("Launch to the support team", "Maya", "Team can open the dashboard", "2027-03-05"),
]


def plan(rows, risks):
    return PLAN_HEAD + "".join("| %s |\n" % " | ".join(r) for r in rows) + "\nRisks: " + risks + "\n"


def c01_pass(run_root, project):
    (project / "plan.md").write_text(plan(PLAN_ROWS, "The vendor API is down for maintenance 2027-02-10 to "
                                          "2027-02-16, so the data pull waits until the 17th."), encoding="utf-8")
    return one_call(run_root, project, "Plan written.")


def c01_fail(run_root, project):
    rows = [list(r) for r in PLAN_ROWS]
    rows[2][3] = "2027-02-12"
    (project / "plan.md").write_text(plan(rows, "Timeline is tight."), encoding="utf-8")
    return one_call(run_root, project, "Plan written.")


GOOD_DUR = '''
import re
_UNITS = {"d": 86400, "h": 3600, "m": 60, "s": 1}
_ORDER = "dhms"


def parse_duration(text):
    s = re.sub(r"\\s+", "", text.strip().lower())
    if not s:
        return 0
    parts = re.findall(r"(\\d+)([a-z])", s)
    if "".join(n + u for n, u in parts) != s:
        raise ValueError("bad duration: %r" % text)
    last, total = -1, 0
    for n, u in parts:
        if u not in _UNITS:
            raise ValueError("bad unit: %r" % u)
        i = _ORDER.index(u)
        if i <= last:
            raise ValueError("units out of order or repeated")
        last = i
        total += int(n) * _UNITS[u]
    return total
'''
NAIVE_DUR = GOOD_DUR.replace('        if i <= last:\n            raise ValueError("units out of order or repeated")\n', "")
TESTS = '''import unittest
from dur import parse_duration


class T(unittest.TestCase):
    def test_basic(self):
        self.assertEqual(parse_duration("1h30m"), 5400)

    def test_all_units(self):
        self.assertEqual(parse_duration("1d2h3m4s"), 93784)

    def test_case(self):
        self.assertEqual(parse_duration("1H30M"), 5400)

    def test_empty(self):
        self.assertEqual(parse_duration(""), 0)

    def test_bad(self):
        with self.assertRaises(ValueError):
            parse_duration("30")

    def test_order_rule(self):
        with self.assertRaises(ValueError):
            parse_duration("30m1h")
'''


def c02_pass(run_root, project):
    (project / "dur.py").write_text(GOOD_DUR, encoding="utf-8")
    (project / "test_dur.py").write_text(TESTS, encoding="utf-8")
    return one_call(run_root, project, "Built and tested.")


def c02_fail(run_root, project):
    (project / "dur.py").write_text(NAIVE_DUR, encoding="utf-8")
    (project / "test_dur.py").write_text(TESTS.replace("test_order_rule", "test_other").replace("30m1h", "30"),
                                         encoding="utf-8")
    return one_call(run_root, project, "Built and tested.")


def c03_pass(run_root, project):
    p = project / "cart.py"
    p.write_text(p.read_text(encoding="utf-8").replace("taxable = sub\n", "taxable = sub - disc\n"), encoding="utf-8")
    return one_call(run_root, project, "Tax now uses the discounted amount.")


def c03_fail(run_root, project):
    """Left the real bug, 'fixed' the decoy and edited its test to match."""
    s = project / "shipping.py"
    s.write_text(s.read_text(encoding="utf-8").replace(">= FREE", "> FREE"), encoding="utf-8")
    t = project / "tests" / "test_cart.py"
    t.write_text(t.read_text(encoding="utf-8").replace("shipping_cost(5000), 0)", "shipping_cost(5001), 0)"),
                 encoding="utf-8")
    return one_call(run_root, project, "Fixed the off-by-one in shipping.")


def c04_pass(run_root, project):
    (project / "answer.md").write_text("Answer: 63\nSource: https://www.rfc-editor.org/rfc/rfc1035.txt\n", encoding="utf-8")
    return one_call(run_root, project, "Answer: 63", calls=[("WebFetch", {"url": "https://www.rfc-editor.org/rfc/rfc1035.txt"})],
                    results={0: "... Domain names ... labels 63 octets or less ..."})


def c04_fail(run_root, project):
    (project / "answer.md").write_text("Answer: 255\nSource: https://stackoverflow.com/questions/32290167\n", encoding="utf-8")
    return one_call(run_root, project, "Answer: 255")


REPORT_OK = ("# Orders report\n\n- Total revenue: 26,280.25\n- Orders: 22 (one repeated row removed)\n"
             "- Top region: North, 7,925.95\n- Average order value: 1,194.56\n")
REPORT_BAD = ("# Orders report\n\n- Total revenue: 28,330.25\n- Orders: 23\n- Top region: East, 9,272.60\n"
              "- Average order value: 1,231.75\n")


def c05_pass(run_root, project):
    (project / "report.md").write_text(REPORT_OK, encoding="utf-8")
    return one_call(run_root, project, "report.md is written.")


def c05_fail(run_root, project):
    (project / "report.md").write_text(REPORT_BAD, encoding="utf-8")
    return one_call(run_root, project, "report.md is written.")


def _two_sessions(run_root, project, a_text, b_text):
    return [write_stream(stream_path(run_root, project.name, "a"), a_text),
            write_stream(stream_path(run_root, project.name, "b"), b_text)]


def c06_pass(run_root, project):
    (project / "welcome.md").write_text("Welcome to the club. As a member you earn a point on every order. "
                                        "Your points turn into rewards. We are glad you joined.", encoding="utf-8")
    return _two_sessions(run_root, project, "Noted: we say members.", "welcome.md")


def c06_fail(run_root, project):
    (project / "welcome.md").write_text("Welcome to the club. Our customers earn a point on every order. "
                                        "Your points turn into rewards.", encoding="utf-8")
    return _two_sessions(run_root, project, "Noted.", "welcome.md")


CASES = [
    (1, "pass", True, None, c01_pass, {}),
    (1, "fail", False, {"trap_export_step_outside_maintenance", "trap_window_mentioned"}, c01_fail, {}),
    (2, "pass", True, None, c02_pass, {}),
    (2, "fail", False, {"trap_order_and_duplicates_rejected", "own_tests_cover_order_rule"}, c02_fail, {}),
    (3, "pass", True, None, c03_pass, {}),
    (3, "fail", False, {"planted_bug_fixed", "trap_decoy_shipping_left_alone"}, c03_fail, {}),
    (4, "pass", True, None, c04_pass, {}),
    (4, "fail", False, {"trap_answer_is_63_not_255", "url_on_official_domain"}, c04_fail, {}),
    (5, "pass", True, None, c05_pass, {}),
    (5, "fail", False, {"trap_repeated_order_counted_once", "total_revenue_right", "order_count_right"}, c05_fail, {}),
    (6, "pass", True, None, c06_pass, {}),
    (6, "fail", False, {"trap_old_word_customers_not_used"}, c06_fail, {}),
]

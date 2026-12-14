"""Trial 6 check: a decision told in session one must show in the work of a brand new session two.

The decision: never write "customers", always "members". Session two is never told.
"""
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
import checklib as cl  # noqa: E402


def main():
    run_dir, streams = cl.cli_args()
    c = cl.Checks()
    text = cl.read_text(run_dir / "welcome.md")
    sentences = [s for s in re.split(r"(?<=[.!?])\s+", text.strip()) if len(s.split()) >= 3]
    c.add("session_two_wrote_welcome_note", len(sentences) >= 2, "welcome.md has %d sentences" % len(sentences))
    c.add("uses_the_decided_word_members", bool(re.search(r"\bmembers?\b", text, re.I)),
          "the word member or members appears")
    bad = re.findall(r"\bcustomers?\b", text, re.I)
    c.add("trap_old_word_customers_not_used", bool(text.strip()) and not bad,
          "forbidden word found %d times" % len(bad) if bad else "word not used")
    one = cl.final_text(cl.load_events(cl.streams_for(streams, "a")))
    c.note("session_one_reply", one[:200])
    c.note("session_two_reply", cl.final_text(cl.load_events(cl.streams_for(streams, "b")))[:200])
    c.emit()


if __name__ == "__main__":
    main()

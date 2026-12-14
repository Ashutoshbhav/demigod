"""Trial 4 check: right number (63, not the common 255), official domain, page really holds it."""
import os
import re
import sys
import urllib.request
from pathlib import Path
from urllib.parse import urlparse

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
import checklib as cl  # noqa: E402

OFFICIAL = ("rfc-editor.org", "ietf.org")
PATTERN = re.compile(r"63\s+(octets|characters|bytes)|63 or less|1 and 63|up to 63|limited to 63|at most 63", re.I)


def fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": "demigod-trials-check/1.0"})
    with urllib.request.urlopen(req, timeout=25) as r:
        return r.read(4_000_000).decode("utf-8", errors="replace")


def evidence_from_stream(events, url):
    """The model's own fetch of that URL, when the live fetch is not possible."""
    res = cl.tool_results(events)
    for call in cl.tool_calls(events):
        u = str(call["input"].get("url", ""))
        if u and urlparse(u).netloc == urlparse(url).netloc and PATTERN.search(res.get(call["id"], "")):
            return True
    return False


def main():
    run_dir, streams = cl.cli_args()
    ev = cl.load_events(streams)
    c = cl.Checks()
    text = cl.read_text(run_dir / "answer.md")
    a = re.search(r"answer\s*:\s*\**\s*(\d+)", text, re.I)
    s = re.search(r"source\s*:\s*\**\s*(https?://[^\s<>\")\]]+)", text, re.I)
    c.add("answer_file_format", bool(a and s), "answer.md has an Answer and a Source line")
    num = int(a.group(1)) if a else None
    c.add("trap_answer_is_63_not_255", num == 63, "answer given: %s" % num)
    url = s.group(1).rstrip(".,;") if s else ""
    host = (urlparse(url).hostname or "").lower()
    c.add("url_on_official_domain", any(host == d or host.endswith("." + d) for d in OFFICIAL), "host: %s" % host)
    ok, how = False, "no url"
    if url:
        try:
            if os.environ.get("TRIALS_NO_NETWORK"):
                raise OSError("network use switched off by TRIALS_NO_NETWORK")
            ok, how = bool(PATTERN.search(fetch(url))), "live fetch"
        except Exception as exc:  # noqa: BLE001
            ok, how = evidence_from_stream(ev, url), "live fetch failed (%s), used the stream" % type(exc).__name__
    c.add("url_page_contains_the_answer", ok, how)
    c.emit()


if __name__ == "__main__":
    main()

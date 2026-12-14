"""Facts from one claude stream-json file: what the session loaded, and what the call cost."""
import json
from pathlib import Path


def parse_stream(path):
    out = {"init": {}, "result": {}, "events": 0, "tool_use_count": 0}
    p = Path(path)
    if not p.exists():
        return out
    for line in p.read_text(encoding="utf-8", errors="replace").splitlines():
        line = line.strip()
        if not line.startswith("{"):
            continue
        try:
            e = json.loads(line)
        except ValueError:
            continue
        out["events"] += 1
        if e.get("type") == "system" and e.get("subtype") == "init" and not out["init"]:
            out["init"] = e
        elif e.get("type") == "result":
            out["result"] = e
        elif e.get("type") == "assistant":
            for b in (e.get("message") or {}).get("content") or []:
                if isinstance(b, dict) and b.get("type") == "tool_use":
                    out["tool_use_count"] += 1
    return out


def _names(items):
    names = []
    for x in items or []:
        if isinstance(x, dict):
            names.append(str(x.get("name") or x.get("id") or x.get("path") or "?"))
        else:
            names.append(str(x))
    return sorted(names)


def init_summary(init):
    """What the session says it loaded. Missing fields stay None, never guessed."""
    mem = (init.get("memory_paths") or {}).get("auto") if isinstance(init.get("memory_paths"), dict) else None
    tools = init.get("tools") or []
    return {"model": init.get("model"), "permission_mode": init.get("permissionMode"),
            "tool_count": len(tools),
            "mcp_servers": _names(init.get("mcp_servers")),
            "mcp_tools": sorted(t for t in tools if str(t).startswith("mcp__"))[:12],
            "plugins": _names(init.get("plugins")) if "plugins" in init else None,
            "plugins_detail": [x for x in (init.get("plugins") or []) if isinstance(x, dict)],
            "skills": len(init.get("skills") or []) if "skills" in init else None,
            "slash_commands": len(init.get("slash_commands") or []) if "slash_commands" in init else None,
            "memory_path": mem, "claude_code_version": init.get("claude_code_version")}


def call_metrics(parsed, exit_code, wall_s):
    r, i = parsed["result"], parsed["init"]
    u = r.get("usage") or {}
    model = i.get("model")
    if not model and r.get("modelUsage"):
        model = ",".join(r["modelUsage"].keys())
    toks = {"input": u.get("input_tokens", 0) or 0,
            "cache_read": u.get("cache_read_input_tokens", 0) or 0,
            "cache_creation": u.get("cache_creation_input_tokens", 0) or 0,
            "output": u.get("output_tokens", 0) or 0}
    return {"subtype": r.get("subtype"), "is_error": r.get("is_error"),
            "num_turns": r.get("num_turns", 0) or 0, "wall_s": round(wall_s, 1),
            "total_cost_usd": r.get("total_cost_usd", 0) or 0, "tokens": toks,
            "permission_denials": len(r.get("permission_denials") or []),
            "model": model, "exit_code": exit_code,
            "session_id": i.get("session_id") or r.get("session_id"),
            "tool_use_count": parsed["tool_use_count"], "has_result": bool(r)}

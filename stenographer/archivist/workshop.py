"""DM-only draft handoff from an Archivist reply."""

import json
import re

ABILITIES = ("STR", "DEX", "CON", "INT", "WIS", "CHA")
DRAFT_BLOCK = re.compile(r"(?:^|\n)```sanctum-draft\s*\n([^\x00]{1,10000}?)\n```\s*$")


def capture_draft(reply):
    match = DRAFT_BLOCK.search(reply["text"])
    if not match:
        return
    try:
        draft = json.loads(match[1])
    except (ValueError, RecursionError):
        return
    if not isinstance(draft, dict) or draft.get("kind") not in ("character", "item", "location", "event"):
        return
    name, description = draft.get("name"), draft.get("description")
    if (not isinstance(name, str) or not 1 <= len(name.strip()) <= 120
            or not isinstance(description, str) or not 1 <= len(description.strip()) <= 6000):
        return
    captured = {"kind": draft["kind"], "name": name.strip(), "description": description.strip()}
    stats = draft.get("stats")
    if (draft["kind"] == "character" and isinstance(stats, dict) and set(stats) == set(ABILITIES)
            and all(type(value) is int and 3 <= value <= 18 for value in stats.values())):
        captured["stats"] = stats
    reply["draft"] = captured
    reply["text"] = reply["text"][:match.start()].rstrip()

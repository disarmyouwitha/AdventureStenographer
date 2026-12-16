"""Render an approved World snapshot for targeted Archivist research."""

from collections import Counter, defaultdict
import json
import re

ENTITY_DIRECTORIES = {
    "character": "characters", "player": "players", "item": "items",
    "location": "locations", "faction": "factions", "creature": "creatures",
    "other": "other",
}
SEGMENT = re.compile(r"^\[(\d+:\d{2}:\d{2}\.\d{3})\] \[([^\]]+)\] ")


def compact(text):
    return " ".join(text.split())


def markdown(text):
    return re.sub(r"([\\`*{}\[\]<>|_])", r"\\\1", compact(text))


def evidence_times(records, sessions, transcripts):
    wanted = defaultdict(set)
    for record in records:
        for cite in record["evidence"]:
            wanted[cite["session_id"], cite["run_id"]].add(cite["segment_id"])
    times = {}
    if transcripts is not None:
        for (session, run), segments in wanted.items():
            if sessions.get(session, {}).get("run_id") != run:
                continue
            file = transcripts / f"{session}.txt"
            if not file.is_file():
                continue
            with file.open(encoding="utf-8") as lines:
                next(lines, None)  # Skip the title.
                for line in lines:
                    match = SEGMENT.match(line)
                    if match and match[2] in segments:
                        times[session, run, match[2]] = match[1]
    return times


def render_world_lite(world, sessions=(), *, transcripts=None):
    """Return the complete projection as relative filenames and UTF-8 text."""
    entities = {record["id"]: record for record in world["entities"]}
    statements = world["statements"]
    aliases = [row for row in world["history"] if row["op"] == "add_alias"]
    records = sorted([*entities.values(), *statements, *aliases], key=lambda row: row["id"])
    refs = {row["id"]: f"R{i}" for i, row in enumerate(records, 1)}
    catalog = {session["id"]: session for session in sessions}
    times = evidence_times(records, catalog, transcripts)
    provenance = world.get("provenance", {})
    sources = sorted({(cite["session_id"], cite["run_id"]) for row in records for cite in row["evidence"]})
    source_refs = {pair: i for i, pair in enumerate(sources, 1)}

    def session_number(row):
        number = provenance.get(row["id"], {}).get("introduced_in_session")
        if number is not None:
            return number
        return next((catalog[cite["session_id"]]["session_number"] for cite in row["evidence"]
                     if catalog.get(cite["session_id"], {}).get("session_number") is not None), None)

    def chronology(row):
        number = session_number(row)
        timestamps = (times.get((cite["session_id"], cite["run_id"], cite["segment_id"]))
                      for cite in row["evidence"])
        timestamp = min((value for value in timestamps if value), default="")
        order = tuple(float(part) for part in timestamp.split(":")) if timestamp else (float("inf"),)
        return number is None, number or 0, order, row["id"]

    def cited(row):
        return f'{row["support"]}; {refs[row["id"]]}'

    def name(ident):
        return entities[ident]["name"] if ident is not None else "unknown"

    def lines(entries):
        return "\n".join(entries) + "\n"

    def jsonl(entries):
        return lines(json.dumps(entry, separators=(",", ":"), ensure_ascii=False) for entry in entries)

    # Source rows store each session/run pair once. R-refs only apply to this generation.
    evidence = [{"source": source_refs[pair], "session_id": pair[0], "run_id": pair[1],
                 "session_number": catalog.get(pair[0], {}).get("session_number")} for pair in sources]
    for row in records:
        anchors = []
        for cite in row["evidence"]:
            pair = cite["session_id"], cite["run_id"]
            segment = cite["segment_id"]
            anchor = [source_refs[pair], segment]
            if timestamp := times.get((*pair, segment)):
                anchor.append(timestamp)
            anchors.append(anchor)
        entry = {"ref": refs[row["id"]], "id": row["id"], "evidence": anchors}
        if "supersedes" in row:
            entry["supersedes"] = row["supersedes"]
        evidence.append(entry)

    ordered = sorted(statements, key=chronology)
    claims, relationships, events, transfers, alias_refs = (defaultdict(list) for _ in range(5))
    relationship_rows = ["ref\tsession\tsupport\tsubject_id\tpredicate\tobject_id\ttext"]
    timeline = ["# Event timeline", "", "Ordered by source session and earliest available evidence timestamp. "
                "The order describes the recording and may include recaps or flashbacks."]
    previous_session = object()
    for row in ordered:
        ref = refs[row["id"]]
        number = session_number(row)
        match row["type"]:
            case "claim":
                claims[row["subject_id"]].append(row)
            case "relationship":
                subject, target = row["subject_id"], row["object_id"]
                relationship_rows.append("\t".join(str(value) for value in (
                    ref, number or "", row["support"], subject, row["predicate"], target, compact(row["text"]),
                )))
                relationships[subject].append(f'- {row["predicate"]} → {markdown(name(target))} ({cited(row)})')
                if target != subject:
                    relationships[target].append(f'- {markdown(name(subject))} → {row["predicate"]} ({cited(row)})')
            case "event":
                if previous_session != number:
                    timeline.extend(["", f"## Session {number}" if number is not None else "## Session unknown", ""])
                    previous_session = number
                participants = ", ".join(f'{part["role"]}={part["entity_id"] or "unknown"}'
                                         for part in row["participants"])
                quantity = row.get("quantity")
                amount = f'; {quantity["amount"]} {markdown(quantity["unit"])}' if quantity else ""
                timeline.append(f'- {row["event_type"]} ({participants}{amount}; {cited(row)}) '
                                f'{markdown(row["text"])}')
                for part in row["participants"]:
                    ident = part["entity_id"]
                    if ident is not None:
                        events[ident].append((row["event_type"], part["role"], ref))
                    if row["event_type"] == "item_transfer" and part["role"] == "item":
                        transfers[ident].append(row)

    for row in aliases:
        alias_refs[row["entity_id"]].append((row["alias"], refs[row["id"]]))
    counts = Counter(entity["type"] for entity in entities.values())
    kinds = Counter(statement["type"] for statement in statements)
    index = [
        "# Approved World index", "",
        f'Entities: {len(entities)}. Active statements: {len(statements)} '
        f'({kinds["claim"]} claims, {kinds["relationship"]} relationships, {kinds["event"]} events).',
        "",
        "Use the profiles, relationships.tsv and timeline.md. Claims and events preserve the approved source "
        "classification (observed, reported, inferred, speculative or unresolved). Multiple active records "
        "can disagree. Historical and superseded records remain in ../campaign.json.",
        "",
        "For each R-ref, find its row in evidence.jsonl. The id is the canonical record ID. Each evidence "
        "array entry is [source number, segment ID, optional transcript timestamp]. Look up the source "
        "row by its source number for the session and run IDs. R-refs may change with the World version.",
    ]
    files = {}
    for kind, directory in ENTITY_DIRECTORIES.items():
        index.extend(["", f"## {directory.capitalize()} ({counts[kind]})", ""])
        group = sorted((entity for entity in entities.values() if entity["type"] == kind),
                       key=lambda row: (row["name"].casefold(), row["id"]))
        for row in group:
            ident = row["id"]
            if not re.fullmatch(r"[a-z0-9_-]{1,96}", ident):
                raise ValueError("Invalid canonical entity ID.")
            filename = f"entities/{directory}/{ident}.md"
            alternate = [markdown(value) for value in row["aliases"]]
            index.append(f'- [{markdown(row["name"])}]({filename})'
                         + (f' · {", ".join(alternate)}' if alternate else ""))
            profile = [f'# {markdown(row["name"])}', "",
                       f'ID: {ident} · {kind} · {refs[ident]}']
            if alternate:
                profile.append(f'Aliases: {", ".join(alternate)}')
            if alias_refs[ident]:
                profile.append("Alias evidence: " + "; ".join(f"{markdown(alias)} ({ref})"
                                                              for alias, ref in alias_refs[ident]))
            if row.get("description"):
                profile.extend(["", markdown(row["description"])])
            if transfers[ident]:
                latest = transfers[ident][-1]
                roles = {part["role"]: part["entity_id"] for part in latest["participants"]}
                profile.extend(["", f'Latest recorded transfer: {markdown(name(roles["giver"]))} → '
                                f'{markdown(name(roles["recipient"]))} ({cited(latest)}). '
                                "A transfer records a change in possession at that point."])
            if claims[ident]:
                profile.extend(["", "## Approved claims and attributes", ""])
                profile.extend(f'- {markdown(claim["text"])} ({cited(claim)})' for claim in claims[ident])
            if relationships[ident]:
                profile.extend(["", "## Relationships", "", *relationships[ident]])
            if events[ident]:
                grouped = defaultdict(list)
                for event_type, role, ref in events[ident]:
                    grouped[event_type, role].append(ref)
                profile.extend(["", "## Events (see timeline.md)", ""])
                profile.extend(f'- {event_type} ({role}): {", ".join(grouped[event_type, role])}'
                               for event_type, role in sorted(grouped))
            files[filename] = lines(profile)
    if len(files) != len(entities):
        raise ValueError("Unknown canonical entity type.")
    return files | {"index.md": lines(index), "relationships.tsv": lines(relationship_rows),
                    "timeline.md": lines(timeline), "evidence.jsonl": jsonl(evidence)}

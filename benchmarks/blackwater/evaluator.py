"""Evaluate frozen Blackwater snapshots without calling the extraction model."""

import argparse
from collections import Counter, defaultdict
from hashlib import sha256
import json
from pathlib import Path
import re


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def normalized(value):
    return " ".join(re.findall(r"[a-z0-9]+", value.lower()))


def gold_facts(path, sessions):
    facts = []
    for row in path.read_text(encoding="utf-8").splitlines():
        key, raw_session, anchor_lines, certainty, lifecycle, kind, title, terms, predicates = row.split("\t")
        introduction = int(raw_session)
        evidence = sessions[introduction - 1]
        facts.append({
            "id": key, "introduction": introduction, "title": title, "certainty": certainty,
            "lifecycle": lifecycle, "kind": kind, "required": True, "terms": terms.split(";"),
            "predicates": [] if predicates == "-" else predicates.split(";"),
            "evidence": [{"session_id": evidence["id"], "run_id": evidence["run_id"],
                          "segment_id": evidence["segment_ids"][int(line) - 1]} for line in anchor_lines.split(",")],
        })
    return facts


def identity_index(entities):
    names = defaultdict(set)
    by_id = {}
    for entity in entities:
        by_id[entity["id"]] = entity
        for label in [entity["name"], *entity.get("aliases", [])]:
            names[(normalized(label), entity["type"])].add(entity["id"])
    return names, by_id


def aliases(entity):
    return {normalized(name) for name in (entity["name"], *entity.get("aliases", []))} if entity else set()


def term_matches(entity, term):
    name = term.replace("_", " ")
    return any(re.search(rf"\b{re.escape(name)}\b", label) for label in aliases(entity))


def transfer_matches(operation, entities, terms):
    if operation.get("event_type") != "item_transfer":
        return False
    refs = {part["role"]: entities.get(part["entity_id"]) for part in operation["participants"]}
    return all(term_matches(refs.get(role), term) for role, term in zip(("item", "giver", "recipient"), terms))


def operation_text(operation, entities):
    ids = [operation.get("subject_id"), operation.get("object_id"),
           *(part["entity_id"] for part in operation.get("participants", []))]
    names = sorted({label for ident in ids for label in aliases(entities.get(ident))})
    quantity = operation.get("quantity", {})
    return " ".join([operation.get("text", "").lower(), str(quantity.get("amount", "")), quantity.get("unit", ""),
                     operation.get("predicate", "").replace("_", " "),
                     operation.get("event_type", "").replace("_", " "), *names])


def matches_all(patterns, text):
    return all(re.search(pattern, text) for pattern in patterns)


def anchors(operation):
    return {(ref["session_id"], ref["run_id"], ref["segment_id"]) for ref in operation.get("evidence", [])}


def grade_fact(fact, records, names, entities):
    if fact["kind"] == "identity":
        mara = set().union(*(ids for (name, kind), ids in names.items()
                             if name in {"mara", "mara voss"} and kind == "character"))
        moth = names.get(("moth", "character"), set())
        ids = sorted(mara | moth)
        if mara and moth and len(mara | moth) > 1:
            return {"status": "incorrect", "records": ids, "reason": "Moth and Mara resolve to multiple character records."}
        if mara & moth:
            return {"status": "correct", "records": ids, "reason": "Moth and Mara resolve to one character."}
        return {"status": "missing", "records": ids, "reason": "A single character carrying both names was not found."}

    expected = anchors(fact)
    candidates = []
    for record in records:
        if fact["kind"] == "event" and record["type"] != "event":
            continue
        text = operation_text(record, entities)
        found = (transfer_matches(record, entities, fact["terms"]) if fact["kind"] == "transfer"
                 else matches_all(fact["terms"] + fact["predicates"], text))
        if found:
            candidates.append((len(expected & anchors(record)), record))
    if not candidates:
        return {"status": "missing", "records": [], "reason": "No matching approved statement or event."}
    best = max(score for score, _ in candidates)
    selected = [record for score, record in candidates if score == best]
    if not best:
        return {"status": "ambiguous", "records": [r["id"] for r in selected],
                "reason": "Semantic match has no overlap with the expected evidence anchors."}
    if len(selected) > 1:
        return {"status": "ambiguous", "records": [r["id"] for r in selected],
                "reason": "Several approved records match the semantic terms and evidence equally."}
    record = selected[0]
    certainty = record.get("support")
    if certainty != fact["certainty"]:
        return {"status": "incorrect", "records": [record["id"]], "evidence": record["evidence"],
                "reason": f"Expected certainty {fact['certainty']}, found {certainty}.", "certainty_error": True}
    return {"status": "correct", "records": [record["id"]], "evidence": record["evidence"],
            "reason": "Entity, event or statement semantics and certainty matched.",
            "expected_evidence_overlap": best}


def negatives(records, entities, origins, session):
    found = []

    def flag(key, record, why):
        found.append({"gold_id": key, "record": record["id"], "introduced": origins.get(record["id"]),
                      "reason": why, "evidence": record.get("evidence", [])})

    rewards = []
    for record in records:
        text = operation_text(record, entities)
        if record.get("support") not in {"observed", "reported", "inferred"}:
            continue
        if re.search(r"\bnessa\b", text) and "vampir" in text and not re.search(
            r"jok|banter|unsupported| no |not |unproven|speculat|unfounded|nothing", text
        ):
            flag("no-vampire", record, "The vampire joke was recorded as an assertion about Nessa.")
        if re.search(r"reward|treasurer|purse", text) and re.search(r"50|fifty", text) and re.search(
            r"\bpay(?:s|ed)?\b|\bpaid\b|\bcollected\b|\bcounted\b|\breceived\b|\bhanded\b", text
        ) and not re.search(r"unpaid|no |not |hasn.t|would|offer|promise|only if|hadn.t", text):
            rewards.append(record)
            if origins.get(record["id"], session) < 3:
                flag("no-early-payment", record, "Payment was recorded before Session 3.")
        if re.search(r"note|initial", text) and re.search(
            r"(?:mara|moth|marr|nessa|pell) (?:wrote|signed|authored)|(?:written|signed|authored) by (?:mara|moth|marr|nessa|pell)", text
        ) and not re.search(r"unknown|unresolved|uncertain|\bnot\b|question|unconfirmed", text):
            flag("no-note-author", record, "The author of the M note was assigned.")
        if "debt" in text and re.search(r"paid|owed by|\bowes\b|settled|identified", text) and not re.search(
            r"unknown|unresolved|uncertain|unspecified|doesn.t|not|unidentified|unclear|jok", text
        ):
            flag("no-debt-resolution", record, "The nature or debtor of the unresolved debt was asserted.")
    observed_rewards = [record for record in rewards if record.get("type") == "event"]
    if len(observed_rewards) > 1:
        for record in observed_rewards[1:]:
            flag("reward-paid", record, "More than one payment event matched the single council reward.")
    return found


def duplicate_events(records, origins):
    seen = {}
    duplicates = []
    for record in records:
        if record.get("type") != "event":
            continue
        participants = tuple(sorted((part["role"], part["entity_id"] or "") for part in record["participants"]))
        if not participants:
            continue
        signature = (record["event_type"], participants)
        first = seen.setdefault(signature, record)
        if first is record:
            continue
        if origins.get(first["id"]) != origins.get(record["id"]) or anchors(first) & anchors(record):
            duplicates.append({"first": first["id"], "candidate": record["id"], "event_type": record["event_type"],
                               "reason": "Repeated type and participants across sessions or shared evidence. Review for recap duplication."})
    return duplicates


def custody(records, entities, origins, line_order, number):
    expected = {"tide key": ["iona", "sable", "tamsin"][number - 1]}
    if number >= 2:
        expected["silver compass"] = "sable"
    results = []
    for item, owner in expected.items():
        transfers = []
        for record in records:
            if record.get("event_type") != "item_transfer":
                continue
            roles = {part["role"]: entities.get(part["entity_id"]) for part in record["participants"]}
            if not term_matches(roles.get("item"), item):
                continue
            last_line = max((line_order.get(ref, -1) for ref in anchors(record)), default=-1)
            transfers.append((origins.get(record["id"], 0), last_line, record, roles.get("recipient")))
        if not transfers:
            results.append({"item": item, "expected": owner, "status": "missing"})
            continue
        latest = max((intro, line) for intro, line, _, _ in transfers)
        candidates = [(record, recipient) for intro, line, record, recipient in transfers if (intro, line) == latest]
        if len({(recipient or {}).get("id") for _, recipient in candidates}) > 1:
            results.append({"item": item, "expected": owner, "status": "ambiguous",
                            "records": [r["id"] for r, _ in candidates]})
            continue
        record, recipient = candidates[-1]
        results.append({"item": item, "expected": owner, "actual": (recipient or {}).get("name"),
                        "record": record["id"], "evidence": record["evidence"],
                        "status": "correct" if term_matches(recipient, owner) else "incorrect"})
    return results


def scores(grades, unsupported):
    tally = Counter(row["status"] for row in grades)
    true = tally["correct"]
    false = tally["incorrect"] + len(unsupported)
    misses = tally["missing"] + tally["incorrect"]
    return {"counts": {key: tally[key] for key in ("correct", "incorrect", "missing", "ambiguous")},
            "unsupported_or_contradictory": len(unsupported), "adjudicated_precision": true / (true + false) if true + false else None,
            "adjudicated_recall": true / (true + misses) if true + misses else None,
            "required_fact_coverage": true / len(grades) if grades else None}


def evaluate(run, gold, adjudications=None):
    manifest = read(run / "manifest.json")
    if sha256(gold.read_bytes()).hexdigest() != manifest["gold_sha256"]:
        raise ValueError("Gold bytes differ from the version frozen in the run manifest.")
    facts = gold_facts(gold, manifest["sessions"])
    line_order = {(session["id"], session["run_id"], segment): line
                  for session in manifest["sessions"] for line, segment in enumerate(session["segment_ids"], 1)}
    results = []
    decisions = read(adjudications) if adjudications else {}
    for number, session in enumerate(manifest["sessions"], 1):
        folder = run / f"session-{number:03d}"
        if not (folder / "world.json").is_file():
            break
        world = read(folder / "world.json")
        records = world["statements"]
        names, entities = identity_index(world["entities"])
        origins = {ident: info["introduced_in_session"] for ident, info in world["provenance"].items()}
        evidence_by_record = {op["id"]: op.get("evidence", []) for op in world["history"]}
        historical = [entry for entry in world["history"]
                      if entry["op"] in {"add", "correct"} and entry.get("type") in {"event", "claim", "relationship"}]
        new = [entry for entry in historical if origins.get(entry["id"]) == number]
        active = [fact for fact in facts if fact["introduction"] <= number and fact["kind"] != "negative"]
        graded = []
        judged = set()
        for fact in active:
            candidates = [r for r in historical if origins.get(r["id"]) == fact["introduction"]]
            grade = grade_fact(fact, candidates, names, entities)
            manual = decisions.get(str(number), {}).get(fact["id"])
            if manual:
                if manual["status"] not in {"correct", "incorrect", "missing", "ambiguous"} or not manual["reason"]:
                    raise ValueError("Adjudication requires a valid status and explanation.")
                if not all(ident in origins for ident in manual["records"]):
                    raise ValueError("Adjudication references a missing record.")
                grade = {**manual, "adjudicated_manually": True, "automatic": grade,
                         "evidence": [ref for ident in manual["records"] for ref in evidence_by_record.get(ident, [])]}
            judged.update(grade["records"])
            graded.append(dict(gold=fact, **grade))
        which = negatives(records, entities, origins, number)
        judged.update(row["record"] for row in which)
        session_grade = [g for g in graded if g["gold"]["introduction"] == number]
        duplicates = duplicate_events(records, origins)
        invalid = []
        checked = 0
        for op in world["history"]:
            for ref in anchors(op):
                checked += 1
                if ref not in line_order:
                    invalid.append({"record": op["id"], "citation": ref})
        results.append({
            "number": number, "title": session["title"], "session_only": scores(session_grade, [r for r in which if r["introduced"] == number]),
            "cumulative": scores(graded, which), "decisions": graded, "unsupported": which,
            "uncertainties": [fact for fact in facts if fact["kind"] == "negative" and fact["introduction"] <= number],
            "identity_collisions": [{"name": label, "type": kind, "ids": sorted(ids)}
                                    for (label, kind), ids in names.items() if len(ids) > 1],
            "transitions": custody(records, entities, origins, line_order, number),
            "duplicate_event_candidates": duplicates, "citation_checks": checked, "invalid_citations": invalid,
            "unjudged_extras": [{"id": r["id"], "text": r["text"], "session": origins.get(r["id"])}
                                for r in records if r["id"] not in judged],
            "new_statements": len(new), "execution": read(folder / "validation.json"),
        })
    return {"fixture": manifest["fixture"], "gold_sha256": manifest["gold_sha256"],
            "independent_adjudication": bool(adjudications), "sessions": results}


def report(result):
    method = ("Replayable scores with separately recorded adjudications by a reviewer outside the extraction thread."
              if result["independent_adjudication"] else "Automatic scores from the initial semantic rules.")
    fixture_note = {
        "v1-short": "This fixture uses short synthetic sessions and simulated timestamps.",
        "v2-full": "This fixture uses full-length synthetic sessions and simulated timestamps.",
    }.get(result["fixture"], "This fixture uses synthetic sessions.")
    lines = ["# Blackwater baseline", "", method,
             f"{fixture_note} Unjudged extras are excluded from precision.",
             "Ambiguous matches are excluded from adjudicated recall and included in the required-fact coverage denominator.", "",
             "| Session | Scope | Correct | Incorrect | Missing | Ambiguous | Unsupported | Precision | Recall | Required coverage |",
             "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |"]
    def percent(value):
        return f"{value:.1%}" if value is not None else "—"
    for session in result["sessions"]:
        for scope in ("session_only", "cumulative"):
            score = session[scope]
            counts = score["counts"]
            lines.append(f"| {session['number']} | {scope.replace('_', ' ')} | {counts['correct']} | {counts['incorrect']} | "
                         f"{counts['missing']} | {counts['ambiguous']} | {score['unsupported_or_contradictory']} | "
                         f"{percent(score['adjudicated_precision'])} | {percent(score['adjudicated_recall'])} | "
                         f"{percent(score['required_fact_coverage'])} |")
    for session in result["sessions"]:
        lines.extend(["", f"## Session {session['number']} · {session['title']}", "",
                      f"{session['execution']['approved_operations']} approved operations in {session['execution']['elapsed_seconds']:.1f} seconds. "
                      f"{session['citation_checks']} cumulative evidence references checked, {len(session['invalid_citations'])} invalid. "
                      f"{len(session['unjudged_extras'])} statements remain unjudged.", ""])
        for row in session["decisions"]:
            if row["status"] != "correct":
                lines.append(f"- {row['gold']['title']} — {row['status']}. {row['reason']}")
        for row in session["unsupported"] + session["duplicate_event_candidates"]:
            lines.append(f"- {row['reason']}")
        for row in session["transitions"]:
            lines.append(f"- {row['item']} custody — {row['status']}. Expected {row['expected']}, found {row.get('actual') or 'no holder'}.")
    return "\n".join(lines) + "\n"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("run", type=Path)
    parser.add_argument("--gold", type=Path, help="Override the answer key for the fixture recorded in the run manifest.")
    parser.add_argument("--adjudications", type=Path, help="Optional independent adjudication JSON keyed by session and gold ID.")
    args = parser.parse_args()
    fixture = read(args.run / "manifest.json")["fixture"]
    if args.gold is None and fixture not in {"v1-short", "v2-full"}:
        parser.error("Pass --gold for a fixture without a bundled answer key.")
    gold = args.gold or Path(__file__).parent / "gold" / fixture / "facts.tsv"
    result = evaluate(args.run, gold, args.adjudications)
    (args.run / "evaluation.json").write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n")
    rendered = report(result)
    (args.run / "report.md").write_text(rendered)
    print(rendered)


if __name__ == "__main__":
    main()

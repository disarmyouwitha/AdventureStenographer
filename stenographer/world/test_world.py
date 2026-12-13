"""Exercise the synthetic world and its human review boundary on either backend."""

from contextlib import closing
from http.client import HTTPConnection
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
import json
import os
import unittest
from uuid import uuid4

from .demo import FIXTURE, mock_extract, seed
from .semantic import Semantic
from ..contracts.session_package import PackageError, normalize_run
from ..persistence.database import MySQL
from ..web.library import Conflict, Library
from ..persistence.test_migrate import clear_test_rows
from ..web.server import LocalServer


class WorldTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        config = os.environ.get("STENOGRAPHER_MYSQL_TEST_CONFIG")
        mysql = MySQL.from_file(config) if config else None
        if mysql:
            from ..persistence.migrate import TRANSFER_TABLES
            if not mysql.settings["database"].endswith("rehearsal"):
                raise ValueError("World tests require an empty rehearsal schema.")
            with closing(mysql.connect()) as db:
                if any(db.execute(f"SELECT 1 FROM {table} LIMIT 1").fetchone() for table in TRANSFER_TABLES):
                    raise ValueError("World tests require an empty rehearsal schema.")
                db.execute("INSERT INTO library_settings VALUES (1, ?)", (str(uuid4()),))
                db.db.commit()
            self.addCleanup(clear_test_rows, mysql)
        self.library = Library(Path(tmp.name) / "library.sqlite3", mysql=mysql)
        self.world, self.sessions, self.entities = seed(self.library)
        self.semantic = Semantic(self.world)

    def scene(self, number):
        ident = self.sessions[number]
        source = self.library.transcript(ident)
        return self.semantic.context(ident, [entry["id"] for entry in source["segments"]])

    def stage(self, context):
        return self.semantic.stage(context, "fixture-rules-v1", mock_extract(context))

    def accept(self, proposal, **replace):
        return self.semantic.decide(proposal["id"], "accepted", actor="Test reviewer", reason="Fixture expectation",
                                    context_revision=self.world.roster()["campaign"]["revision"], replace=replace or None)

    def test_fixture_ownership_review_correction_and_source_changes(self):
        fixture = json.loads(FIXTURE.read_text(encoding="utf-8"))
        expected = [case for case in fixture["expected"] if case["kind"] in {"acquisition", "transfer", "loss"}]
        item = self.entities["Tide Compass"]
        events = []
        for case in expected:
            context = self.scene(case["scene"][0])
            run = self.stage(context)
            self.assertEqual(self.stage(context), run)
            proposal, = self.semantic.proposals(run)
            self.assertEqual(proposal["payload"]["at_ms"], case["scene"][1])
            self.assertEqual(proposal["payload"]["kind"], case["kind"])
            if case["kind"] == "transfer":
                self.assertTrue(proposal["uncertainty"]["unresolved"])
                with self.assertRaises(PackageError):
                    self.accept(proposal)
                self.assertEqual(self.world.detail(item)["holder_id"], self.entities["Ivo"])
                events.append(self.accept(proposal, giver_id=self.entities["Ivo"]))
                self.assertEqual(self.world.detail(item)["holder_id"], self.entities[case["recipient"]])
            else:
                events.append(self.accept(proposal))
                holder = self.entities[case["holder"]] if case["holder"] else None
                self.assertEqual(self.world.detail(item)["holder_id"], holder)

        self.assertEqual(self.world.detail(item, before=3)["holder_id"], self.entities["Mira"])
        self.assertEqual(self.world.detail(item)["ownership_state"], "lost")
        first = self.world.detail(item)["events"][0]
        evidence, = first["evidence"]
        edit = self.scene(1)
        character = self.library.save_character({"name": "Synthetic source character"})
        self.library.assign_character({"session_id": evidence["session_id"], "scope": "segment",
                                       "target": evidence["segment_id"], "character_id": character["id"],
                                       "revision": 0})
        with self.assertRaises(Conflict):
            self.stage(edit)
        detail = self.world.detail(item)
        self.assertEqual(detail["ownership_state"], "lost")
        self.assertTrue(detail["events"][0]["needs_review"])
        self.assertTrue(detail["events"][0]["evidence"][0]["needs_review"])

        corrected = {"revision": 1, "title": "Vell found the compass", "item_id": item, "kind": "acquisition",
                     "recipient_id": self.entities["Vell"], "reason": "The DM clarified the earlier narration.",
                     "evidence": [{"note": "Synthetic DM clarification after play."}]}
        self.assertEqual(self.world.correct_event(events[0], corrected, actor="Test GM"), events[0])
        latest = self.world.detail(item)
        self.assertEqual(len(latest["events"]), 3)
        self.assertEqual(latest["ownership_state"], "disputed")
        self.assertTrue(latest["events"][1]["needs_review"])
        self.assertEqual([revision["revision"] for revision in latest["events"][0]["revisions"]], [2, 1])
        with self.assertRaises(Conflict):
            self.world.correct_event(events[0], corrected, actor="Test GM")

    def test_context_separates_player_portrayal_and_later_entities(self):
        evidence = self.scene(1)["segments"][3]
        self.assertEqual(evidence["player_id"], self.entities["Alex"])
        self.assertEqual(evidence["portrayed_character_id"], self.entities["Ivo"])
        unclear = next(s for s in self.scene(2)["segments"] if s["speaker_label"] == "SPEAKER_03")
        self.assertIsNone(unclear["player_id"])
        self.assertIsNone(unclear["portrayed_character_id"])
        future = self.world.add_entity({"kind": "character", "name": "Mira", "character_role": "npc",
                                        "session_id": self.sessions[3]})
        previous = self.scene(2)
        self.assertIn(self.entities["Mira"], {e["id"] for e in previous["entities"]})
        self.assertNotIn(future, {e["id"] for e in previous["entities"]})
        proposal = mock_extract(previous)[0]
        proposal["payload"]["recipient_id"] = future
        with self.assertRaises(PackageError):
            self.semantic.stage(previous, "test-invalid-future-entity", [proposal])

    def test_reprocessing_does_not_overwrite_or_duplicate_approved_records(self):
        first = self.scene(1)
        approved, = self.semantic.proposals(self.stage(first))
        self.accept(approved)
        second = self.scene(1)
        repeated, = self.semantic.proposals(self.stage(second))
        with self.assertRaises(Conflict):
            self.accept(repeated)
        output = mock_extract(second)[0]
        support = second["segments"][2]
        output["evidence"].append({"run_id": second["run_id"], "segment_id": support["segment_id"],
                                   "segment_revision": support["segment_revision"]})
        overlap = self.semantic.stage(second, "fixture-overlap-v1", [output])
        candidate, = self.semantic.proposals(overlap)
        with self.assertRaises(Conflict):
            self.accept(candidate)
        self.assertEqual(len(self.world.detail(self.entities["Tide Compass"])["events"]), 1)

    def test_public_proxy_identity_cannot_access_world(self):
        with LocalServer(0, self.library, public_origin="https://example.test", world=True) as server:
            thread = Thread(target=server.serve_forever, daemon=True)
            thread.start()
            self.addCleanup(thread.join)
            self.addCleanup(server.shutdown)
            try:
                for actor, status in (("public", 404), ("invited-test-user", 200)):
                    with closing(HTTPConnection(*server.server_address, timeout=3)) as conn:
                        conn.request("GET", "/api/world", headers={"Host": server.host, "X-Stenographer-User": actor})
                        with conn.getresponse() as response:
                            self.assertEqual(response.status, status)
                with closing(HTTPConnection(*server.server_address, timeout=3)) as conn:
                    conn.request("GET", "/api/world/setup", headers={"Host": server.host,
                                                                    "X-Stenographer-User": "invited-test-user"})
                    with conn.getresponse() as response:
                        self.assertEqual(response.status, 404)
            finally:
                server.shutdown()

    def test_review_api_requires_current_human_decision_and_scoped_identities(self):
        first, = self.semantic.proposals(self.stage(self.scene(1)))
        self.accept(first)
        proposal, = self.semantic.proposals(self.stage(self.scene(2)))
        ident = proposal["id"]
        future = self.world.add_entity({"kind": "character", "name": "Future visitor", "character_role": "npc",
                                        "session_id": self.sessions[3]})
        with LocalServer(0, self.library, public_origin="https://review.example", world=True) as server:
            thread = Thread(target=server.serve_forever, daemon=True, kwargs={"poll_interval": .01})
            thread.start()

            def request(path, method="GET", data=None, *, actor="reviewer", origin=server.origin):
                headers = {"Host": server.host, "X-Stenographer-User": actor, "Origin": origin,
                           "Content-Type": "application/json"}
                with closing(HTTPConnection(*server.server_address, timeout=3)) as conn:
                    conn.request(method, "/api/world/review" + path, json.dumps(data) if data is not None else None, headers)
                    with conn.getresponse() as response:
                        return response.status, json.load(response)

            try:
                self.assertEqual(request("", actor="public")[0], 404)
                status, queue = request("?status=open&page=0")
                self.assertEqual(status, 200)
                self.assertEqual([entry["id"] for entry in queue["entries"]], [ident])
                status, detail = request("/" + ident)
                self.assertEqual(status, 200)
                self.assertTrue(detail["evidence"])
                self.assertEqual(detail["ownership"]["holder"]["id"], self.entities["Ivo"])
                self.assertNotIn(future, {choice["id"] for choice in detail["choices"]["giver_id"]})
                decision = {"id": ident, "decision": "deferred", "context_revision": detail["context_revision"],
                            "decision_revision": detail["decision_revision"]}
                self.assertEqual(request("/decision", "POST", decision, actor="public")[0], 404)
                self.assertEqual(request("/decision", "POST", decision, origin="https://unsafe.test")[0], 403)
                self.assertEqual(request("/decision", "POST", decision)[0], 200)
                self.assertEqual(request("/decision", "POST", decision)[0], 409)
                decision.update(decision="accepted", decision_revision=1, reason="Confirmed with the table.",
                                actor="fake body actor")
                self.assertEqual(request("/decision", "POST", decision)[0], 400)
                decision["replace"] = {"giver_id": future}
                self.assertEqual(request("/decision", "POST", decision)[0], 400)
                decision["replace"] = {"giver_id": self.entities["Ivo"], "at_ms": 0}
                self.assertEqual(request("/decision", "POST", decision)[0], 400)
                decision["replace"] = {"giver_id": self.entities["Ivo"], "title": "Ivo lends the compass to Mira"}
                self.assertEqual(request("/decision", "POST", decision)[0], 200)
                status, detail = request("/" + ident)
                self.assertEqual(status, 200)
                self.assertEqual([(entry["decision"], entry["actor"]) for entry in detail["decisions"]],
                                 [("accepted", "reviewer"), ("deferred", "reviewer")])
                self.assertEqual(self.world.detail(self.entities["Tide Compass"])["holder_id"], self.entities["Mira"])
                self.assertEqual(request("?status=accepted")[1]["entries"][0]["id"], ident)
            finally:
                server.shutdown()
                thread.join()

    def test_world_setup_preserves_workshop_ids_and_keeps_speakers_separate(self):
        workshop = self.library.save_character({"name": "Harbor guide"})
        new_id = str(uuid4())
        run = {"run_id": "harbor-setup-test", "completed_at": "2026-01-01T00:00:00+00:00", "model": "test",
               "source": {"filename": "Harbor visit.wav", "sha256": "f" * 64}}
        pack, transcript = normalize_run(
            campaign_id=self.library.campaign_id, session_id=new_id, run=run,
            transcript={"language": "en", "segments": [
                {"start": 1, "end": 2, "speaker": "SPEAKER_01", "text": "I'm looking for the harbor guide.", "words": []}
            ]},
        )
        self.library.save(pack, transcript, "Harbor visit")
        with LocalServer(0, self.library, world=True) as server:
            thread = Thread(target=server.serve_forever, daemon=True, kwargs={"poll_interval": .01})
            thread.start()

            def request(data=None, *, origin=server.origin):
                headers = {"Origin": origin, "Content-Type": "application/json"}
                with closing(HTTPConnection(*server.server_address, timeout=3)) as conn:
                    method = "GET" if data is None else "POST"
                    conn.request(method, "/api/world/setup", json.dumps(data) if data else None, headers)
                    with conn.getresponse() as response:
                        return response.status, json.load(response)

            try:
                code, setup = request()
                self.assertEqual(code, 200)
                self.assertEqual(setup["unregistered"][0]["id"], new_id)
                self.assertEqual(setup["characters"][0]["id"], workshop["id"])
                register = {"operation": "session", "session_id": new_id, "sequence": 4}
                self.assertEqual(request(register, origin="http://example.invalid")[0], 403)
                self.assertEqual(request(register)[0], 200)
                self.assertEqual(request(register)[0], 409)
                character = {"operation": "character", "character_id": workshop["id"], "character_role": "npc"}
                self.assertEqual(request(character)[0], 200)
                self.assertEqual(request(character)[0], 409)
                self.assertEqual(self.world.detail(workshop["id"])["entity"]["character_role"], "npc")
                self.assertEqual(self.library.transcript(new_id)["assignments"], [])
                self.assertEqual(request()[1]["unregistered"], [])
            finally:
                server.shutdown()
                thread.join()

    def test_manual_world_event_retains_exact_transcript_evidence(self):
        source = self.library.transcript(self.sessions[1])
        line = source["segments"][0]
        with LocalServer(0, self.library, world=True) as server:
            thread = Thread(target=server.serve_forever, daemon=True, kwargs={"poll_interval": .01})
            thread.start()

            def post(path, data):
                with closing(HTTPConnection(*server.server_address, timeout=3)) as conn:
                    conn.request("POST", path, json.dumps(data),
                                 {"Origin": server.origin, "Content-Type": "application/json"})
                    with conn.getresponse() as response:
                        return response.status, json.load(response)

            try:
                status, record = post("/api/world/entities", {"kind": "location", "name": "The lantern stairs",
                                                              "session_id": self.sessions[1]})
                self.assertEqual(status, 201)
                self.assertEqual(self.world.detail(record["id"])["entity"]["kind"], "location")
                alias = {"entity_id": record["id"], "term": "Lantern steps", "preferred": "The lantern stairs",
                         "session_id": self.sessions[1]}
                alias_status, alias_result = post("/api/world/aliases", alias)
                self.assertEqual(alias_status, 200)
                last_revision = self.world.roster()["campaign"]["revision"]
                self.assertEqual(post("/api/world/aliases", alias), (200, alias_result))
                self.assertEqual(self.world.roster()["campaign"]["revision"], last_revision)

                status, event = post("/api/world/events", {
                    "session_id": source["id"], "kind": "occurrence", "title": "The fog bell rings",
                    "at_ms": line["start_ms"], "evidence": [{"run_id": source["run_id"], "segment_id": line["id"],
                                                             "segment_revision": 0}],
                })
                self.assertEqual(status, 201)
                row, = self.world.timeline(kind="occurrence")["entries"]
                self.assertEqual(row["id"], event["id"])
                self.assertEqual(row["actor"], "Local editor")
                self.assertEqual(row["evidence"][0]["excerpt"], line["text"])
                relation = {"session_id": source["id"], "subject_id": self.entities["Mira"], "predicate": "member_of",
                            "object_id": record["id"], "state": "rumor", "evidence": [{"note": "An unverified claim."}]}
                self.assertEqual(post("/api/world/relationships", relation)[0], 400)
                relation["object_id"] = self.entities["Salt Wardens"]
                status, approved = post("/api/world/relationships", relation)
                self.assertEqual(status, 201)
                saved = next(item for item in self.world.detail(self.entities["Mira"])["relationships"]
                             if item["id"] == approved["id"])
                self.assertEqual(saved["state"], "rumor")
                relation.update(id=approved["id"], revision=1, state="retracted", reason="The rumor was withdrawn.")
                self.assertEqual(post("/api/world/relationships/correct", relation)[0], 200)
                self.assertEqual(post("/api/world/relationships/correct", relation)[0], 409)
                revisions = next(item["revisions"] for item in self.world.detail(self.entities["Mira"])["relationships"]
                                 if item["id"] == approved["id"])
                self.assertEqual([revision["state"] for revision in revisions], ["retracted", "rumor"])
                self.assertTrue(all(item["id"] != approved["id"] for item in
                                    self.world.detail(self.entities["Mira"], through=self.sessions[1])["relationships"]))
            finally:
                server.shutdown()
                thread.join()

    def test_timeline_filters_and_narrative_ownership_preserve_human_revisions(self):
        item = self.entities["Tide Compass"]
        ids = []
        for number in (1, 2, 3):
            proposal, = self.semantic.proposals(self.stage(self.scene(number)))
            ids.append(self.accept(proposal, giver_id=self.entities["Ivo"]) if number == 2 else self.accept(proposal))
        checkpoint = self.sessions[2]
        self.world.add_term("Mirror Compass", "Tide Compass", actor="Fixture", entity_id=item, session_id=self.sessions[3])
        after_transfer = self.world.detail(item, through=checkpoint)
        self.assertEqual(after_transfer["holder_id"], self.entities["Mira"])
        self.assertEqual(after_transfer["through"]["sequence"], 2)
        self.assertNotIn("Mirror Compass", after_transfer["aliases"])
        self.assertEqual(self.world.detail(item)["ownership_state"], "lost")
        self.assertIn("Mirror Compass", self.world.detail(item)["aliases"])
        historic = self.world.timeline(through=checkpoint, related=item)
        self.assertEqual([row["id"] for row in historic["entries"]], ids[:2])
        self.assertEqual([row["kind"] for row in historic["entries"]], ["acquisition", "transfer"])
        self.assertTrue(historic["entries"][0]["evidence"][0]["segment_id"])
        self.assertEqual([row["id"] for row in self.world.timeline(kind="loss")["entries"]], [ids[2]])
        self.assertEqual(self.world.timeline(page=1)["entries"], [])
        future = self.world.add_entity({"kind": "character", "character_role": "npc", "name": "Late arrival",
                                        "session_id": self.sessions[3]})
        with self.assertRaises(PackageError):
            self.world.correct_event(ids[0], {"revision": 1, "kind": "acquisition", "title": "Impossible owner",
                "item_id": item, "recipient_id": future, "reason": "Synthetic attempt",
                "evidence": [{"note": "Synthetic witness"}]}, actor="Fixture")
        self.assertEqual(self.world.detail(item, through=self.sessions[1])["holder_id"], self.entities["Ivo"])
        loss = self.world.detail(item)["events"][-1]
        self.world.correct_event(loss["id"], {"revision": 1, "kind": "loss", "title": loss["title"], "item_id": item,
            "giver_id": loss["giver_id"], "state": "retracted", "reason": "Synthetic eyewitness correction",
            "evidence": [{"note": "The compass was recovered before it could fall."}]}, actor="Fixture")
        self.assertEqual(self.world.detail(item)["holder_id"], self.entities["Mira"])
        self.assertEqual([row["id"] for row in self.world.timeline()["entries"]], ids[:2])
        self.assertEqual(self.world.detail(item)["events"][-1]["revisions"][1]["revision"], 1)

    def test_entity_review_can_reuse_an_existing_record_without_changing_it(self):
        context = self.scene(1)
        line = context["segments"][5]
        proposal = {"kind": "entity", "payload": {"kind": "character", "name": "Vell", "character_role": "npc"},
                    "evidence": [{"segment_id": line["segment_id"], "segment_revision": line["segment_revision"],
                                  "run_id": context["run_id"]}]}
        run = self.semantic.stage(context, "fixture-identity", [proposal])
        staged, = self.semantic.proposals(run)
        ident = staged["id"]
        candidates = self.semantic.review_detail(ident)["existing_entities"]
        self.assertIn(self.entities["Vell"], {candidate["id"] for candidate in candidates})
        arguments = {"actor": "Test reviewer", "reason": "The name refers to the known harbor guide.",
                     "context_revision": context["context_revision"], "decision_revision": 0}
        with self.assertRaises(Conflict):
            self.semantic.decide(ident, "accepted", **arguments)
        with self.assertRaises(PackageError):
            self.semantic.decide(ident, "accepted", existing_entity=self.entities["Tide Compass"], **arguments)
        canonical_before = self.world.detail(self.entities["Vell"])
        target = self.semantic.decide(ident, "accepted", existing_entity=self.entities["Vell"], **arguments)
        self.assertEqual(target, self.entities["Vell"])
        self.assertEqual(self.semantic.review_detail(ident)["result_entity"]["id"], target)
        self.assertEqual(self.world.detail(target), canonical_before)
        self.assertEqual(self.world.roster()["campaign"]["revision"], context["context_revision"])

    def test_world_search_matches_normalized_aliases_and_respects_narrative_scope(self):
        aliases = self.world.search("LOW LANTURN")["records"]
        self.assertEqual([row["id"] for row in aliases], [self.entities["Low Lantern"]])
        self.assertEqual(aliases[0]["alias"], "Low Lanturn")
        future = self.world.add_entity({"kind": "location", "name": "Étoile Tower", "session_id": self.sessions[3]})
        self.assertEqual(self.world.search("ÉTOILE", through=self.sessions[2])["records"], [])
        self.assertEqual(self.world.search("ÉTOILE")["records"][0]["id"], future)
        self.assertEqual(self.world.search("bell at glass")["sessions"][0]["id"], self.sessions[1])

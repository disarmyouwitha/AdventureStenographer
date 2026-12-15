"""Synthetic regressions for the initial Blackwater evaluator."""

from pathlib import Path
from unittest import TestCase
from unittest.mock import patch
from types import SimpleNamespace
from uuid import UUID

from benchmarks.blackwater.evaluator import custody, grade_fact, identity_index, negatives, scores
from benchmarks.blackwater.runner import documents, reset


def entity(ident, name, category="character", aliases=()):
    return {"id": ident, "name": name, "type": category, "aliases": list(aliases)}


class EvaluationTests(TestCase):
    def test_stable_source_anchors_across_lab_campaigns(self):
        fixtures = Path(__file__).parent / "fixtures/v1-short"
        first = documents(fixtures, 1, str(UUID(int=1)))
        second = documents(fixtures, 1, str(UUID(int=2)))
        self.assertEqual(first[3], second[3])
        self.assertEqual(first[2]["run_id"], second[2]["run_id"])
        self.assertNotEqual(first[2]["package_id"], second[2]["package_id"])

    def test_moth_mara_split_and_combined_identity(self):
        fact = {"kind": "identity"}
        names, entities = identity_index([entity("moth", "Moth"), entity("mara", "Mara Voss")])
        self.assertEqual(grade_fact(fact, [], names, entities)["status"], "incorrect")
        names, entities = identity_index([entity("mara", "Mara Voss", aliases=["Moth"])])
        self.assertEqual(grade_fact(fact, [], names, entities)["status"], "correct")

    def test_incorrect_item_custody(self):
        _, entities = identity_index([entity("key", "Brass tide key", "item"), entity("iona", "Iona")])
        event = {"id": "transfer", "event_type": "item_transfer", "evidence": [],
                 "participants": [{"role": "item", "entity_id": "key"}, {"role": "recipient", "entity_id": "iona"}]}
        verdict = custody([event], entities, {"transfer": 2}, {}, 2)
        self.assertEqual(verdict[0]["status"], "incorrect")
        self.assertEqual(verdict[0]["expected"], "sable")

    def test_forbidden_claims_and_reward_duplicates(self):
        rows = [
            ("early", "event", "The treasurer paid the party a 50 gold reward."),
            ("second", "event", "The treasurer pays the party a 50 gold reward."),
            ("vampire", "claim", "Nessa is a vampire."),
            ("joke", "claim", "The joke that Nessa is a vampire is unsupported."),
            ("note", "claim", "The note was signed by Moth."),
            ("debt", "claim", "The debt is owed by Pell."),
        ]
        records = [dict(id=ident, type=kind, text=text, support="observed") for ident, kind, text in rows]
        flags = negatives(records, {}, {"early": 1, "second": 3}, 3)
        self.assertEqual({flag["gold_id"] for flag in flags},
                         {"no-early-payment", "reward-paid", "no-vampire", "no-note-author", "no-debt-resolution"})
        self.assertNotIn("joke", {flag["record"] for flag in flags})

    def test_reset_rejects_wrong_confirmation_before_stopping_any_service(self):
        with patch("benchmarks.blackwater.runner.subprocess.run") as stop:
            with self.assertRaisesRegex(ValueError, "current laboratory campaign UUID"):
                reset(SimpleNamespace(campaign_id="lab-campaign"), None, "wrong-campaign")
            stop.assert_not_called()

    def test_ambiguous_records_excluded_from_adjudicated_recall(self):
        result = scores([{"status": "correct"}, {"status": "ambiguous"}], [])
        self.assertEqual(result["adjudicated_recall"], 1.0)
        self.assertEqual(result["required_fact_coverage"], .5)

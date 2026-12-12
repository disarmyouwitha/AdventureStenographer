"""Opt-in populated round trip against an empty MySQL restore rehearsal schema."""

from contextlib import closing
from io import BytesIO
import os
from pathlib import Path
import tempfile
import unittest
import wave
from uuid import uuid4

from .database import MySQL
from .migrate import TRANSFER_TABLES, backup_sqlite, export_sqlite, import_sqlite
from ..ai.jobs import AIJobs
from ..contracts.session_package import normalize_run
from ..web.access import Membership
from ..web.jobs import Jobs
from ..web.library import Library
from ..world.model import World
from ..world.notes import DMNotes


def clear_test_rows(mysql):
    if not mysql.settings["database"].endswith(("rehearsal", "restore")):
        raise ValueError("Refusing to clear a non-test schema.")
    with closing(mysql.connect()) as db, db:
        for table in reversed(TRANSFER_TABLES):
            if table == "world_entities":
                db.execute("DELETE FROM world_entities WHERE player_id IS NOT NULL")
            db.execute(f"DELETE FROM {table}")


@unittest.skipUnless(os.environ.get("STENOGRAPHER_MYSQL_RESTORE_CONFIG"), "isolated MySQL restore schema required")
class MigrationTests(unittest.TestCase):
    def test_populated_library_round_trip(self):
        mysql = MySQL.from_file(os.environ["STENOGRAPHER_MYSQL_RESTORE_CONFIG"])
        if not mysql.settings["database"].endswith("restore"):
            raise ValueError("Migration tests require a dedicated empty schema ending in restore.")
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            library = Library(root / "source.sqlite3")
            jobs = Jobs(library, root / "audio-jobs")
            recording = BytesIO()
            with wave.open(recording, "wb") as audio:
                audio.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
                audio.writeframes(b"\0" * 32000)
            size = recording.tell()
            recording.seek(0)
            job = jobs.upload(recording, size, "Étoile 🌙.wav", 2, "gpu")
            jobs.prepare_waiting(job["id"])
            claim = jobs.claim()
            for index in (1, 2):
                session_id = str(uuid4())
                manifest, transcript = normalize_run(
                    campaign_id=library.campaign_id, session_id=session_id,
                    run={"run_id": f"synthetic-{index}", "completed_at": "2026-12-10T00:00:00+00:00",
                         "model": "test", "source": {"sha256": str(index) * 64, "filename": job["filename"]}},
                    transcript={"language": "en", "segments": [
                        {"start": 1, "end": 2, "speaker": "SPEAKER_00", "text": "Un écu 🛡️", "words": []}]},
                )
                library.save(manifest, transcript, f"Synthetic {index}")
                character = library.save_character({"name": "Étoile 🌙"})
                library.assign_character({"session_id": session_id, "scope": "speaker", "target": "SPEAKER_00",
                                          "character_id": character["id"], "revision": 0})
                segment = library.transcript(session_id)["segments"][0]
                library.revise_dialogue({"session_id": session_id, "run_id": manifest["run_id"],
                                         "segment_id": segment["id"], "revision": 0, "text": "An iron écu 🛡️"},
                                        actor="rehearsal")
                library.register_recording(str(index) * 64, job["id"], job["filename"])
                if index == 2:
                    trash_id = library.move_to_trash(session_id)["trash_id"]
            world = World(library)
            world.create("Synthetic rollback rehearsal")
            active = library.sessions()[0]["id"]
            world.add_session(active, 1)
            player = world.add_entity({"kind": "player", "name": "Synthetic Player"})
            character_id = world.adopt_workshop_character(library.characters()[0]["id"], role="pc", player_id=player)
            item = world.add_entity({"kind": "item", "name": "Copper écu"})
            world.record_event({"session_id": active, "at_ms": 1000, "kind": "acquisition", "title": "Found the écu",
                                "item_id": item, "recipient_id": character_id, "evidence": [{"note": "Fictional"}]},
                               actor="rehearsal")
            ai_job, = AIJobs(library).enqueue({"task": "proofread", "session_id": active})
            Membership(library).grant("fixture-reviewer", "dm")
            DMNotes(library).revise({"session_id": active, "revision": 0, "body": "A synthetic private note."},
                                    actor="fixture-reviewer")
            snapshot = root / "snapshot.sqlite3"
            backup_sqlite(library.database, snapshot)
            counts = import_sqlite(snapshot, mysql)
            self.addCleanup(clear_test_rows, mysql)
            self.assertEqual(counts["session_trash"], 1)
            self.assertEqual(counts["dialogue_revisions"], 1)
            self.assertEqual(counts["jobs"], 1)
            self.assertEqual(counts["world_evidence"], 1)
            self.assertEqual(counts["ai_jobs"], 1)
            self.assertEqual(counts["campaign_members"], 1)
            self.assertEqual(counts["dm_note_revisions"], 1)
            with self.assertRaises(ValueError):
                import_sqlite(snapshot, mysql)
            restored = root / "restored.sqlite3"
            self.assertEqual(export_sqlite(mysql, restored), counts)
            recovered = Library(restored)
            self.assertEqual(recovered.campaign_id, library.campaign_id)
            self.assertEqual(Membership(recovered).role("fixture-reviewer"), "dm")
            self.assertEqual(DMNotes(recovered).read(active), DMNotes(library).read(active))
            self.assertEqual(recovered.sessions(), library.sessions())
            self.assertEqual(recovered.characters(), library.characters())
            self.assertEqual(World(recovered).detail(item), world.detail(item))
            self.assertEqual(AIJobs(recovered).detail(ai_job["id"]), AIJobs(library).detail(ai_job["id"]))
            self.assertEqual(Jobs(recovered, jobs.directory).worker_audio(job["id"], claim["lease"]).read_bytes(),
                             b"synthetic audio")
            reopened = recovered.restore(trash_id)
            restored_session = recovered.transcript(reopened["session_id"])
            self.assertEqual(restored_session["segments"][0]["text"], "An iron écu 🛡️")
            self.assertEqual(restored_session["assignments"][0]["character_id"], character["id"])

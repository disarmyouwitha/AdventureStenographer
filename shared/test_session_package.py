import hashlib
import json
from pathlib import Path
import stat
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
import warnings
from zipfile import ZipFile, ZipInfo

from shared.session_package import LIMITS, PackageError, read_package, write_package


CAMPAIGN = "17e59455-2a20-49c7-8a10-9020b174a992"
SESSION = "b966837d-bf69-4867-81df-32095ec77fb1"
OTHER = "1a91a868-b887-4bdb-a086-fe1aaaa2a514"


class SessionPackageTests(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.directory = Path(directory.name)
        self.run = {
            "run_id": "synthetic-recording-run",
            "completed_at": "2026-12-09T22:00:00+00:00",
            "model": "synthetic",
            "source": {"sha256": "a" * 64},
        }
        self.transcript = {
            "language": "en",
            "segments": [{
                "text": "Hello there.",
                "speaker": "SPEAKER_00",
                "start": 0.1249,
                "end": 2.25,
                "words": [
                    {"word": "Hello", "start": 0.125, "end": 0.5, "speaker": "SPEAKER_01"},
                    {"word": "there."},
                ],
            }],
        }
        self.package = self.directory / "session.adventure"
        write_package(self.package, campaign_id=CAMPAIGN, session_id=SESSION, run=self.run, transcript=self.transcript)

    def read(self, path=None, *, campaign=CAMPAIGN, session=SESSION):
        return read_package(path or self.package, campaign_id=campaign, session_id=session)

    def altered(self, transform):
        with ZipFile(self.package) as original:
            entries = {name: original.read(name) for name in original.namelist()}
        path = self.directory / "altered.adventure"
        with ZipFile(path, "w") as target:
            transform(entries, target)
        return path

    def test_round_trip_preserves_timing_unknowns_and_labels(self):
        manifest, transcript = self.read()
        self.assertEqual(manifest["source_sha256"], self.run["source"]["sha256"])
        segment, = transcript["segments"]
        self.assertEqual((segment["start_ms"], segment["end_ms"], segment["speaker"]), (125, 2250, "SPEAKER_00"))
        self.assertEqual(segment["words"][0]["speaker"], "SPEAKER_01")
        self.assertEqual(segment["words"][1], {"text": "there.", "start_ms": None, "end_ms": None, "speaker": None})

    def test_repeat_export_is_stable_and_file_cannot_be_overwritten(self):
        second = self.directory / "second.adventure"
        options = dict(campaign_id=CAMPAIGN, session_id=SESSION, run=self.run, transcript=self.transcript)
        write_package(second, **options)
        self.assertEqual(self.read(), self.read(second))
        with self.assertRaises(FileExistsError):
            write_package(second, **options)

    def test_mismatched_campaign_or_session_rejected(self):
        with self.assertRaisesRegex(PackageError, "different campaign"):
            self.read(campaign=OTHER)
        with self.assertRaisesRegex(PackageError, "different session"):
            self.read(session=OTHER)

    def test_transcript_checksum_mismatch_rejected(self):
        def corrupt(entries, target):
            target.writestr("manifest.json", entries["manifest.json"])
            target.writestr("transcript.json", entries["transcript.json"] + b" ")
        with self.assertRaisesRegex(PackageError, "checksum"):
            self.read(self.altered(corrupt))

    def test_duplicate_segment_id_rejected_even_with_valid_checksum(self):
        def duplicate_segment(entries, target):
            manifest = json.loads(entries["manifest.json"])
            transcript = json.loads(entries["transcript.json"])
            transcript["segments"] *= 2
            payload = json.dumps(transcript).encode()
            manifest["files"]["transcript.json"] = hashlib.sha256(payload).hexdigest()
            target.writestr("manifest.json", json.dumps(manifest))
            target.writestr("transcript.json", payload)
        with self.assertRaisesRegex(PackageError, "Duplicate segment"):
            self.read(self.altered(duplicate_segment))

    def test_path_traversal_rejected(self):
        def traversal(entries, target):
            target.writestr("manifest.json", entries["manifest.json"])
            target.writestr("../transcript.json", entries["transcript.json"])
        with self.assertRaisesRegex(PackageError, "unsupported entries"):
            self.read(self.altered(traversal))

    def test_symlink_rejected(self):
        def symlink(entries, target):
            target.writestr("manifest.json", entries["manifest.json"])
            link = ZipInfo("transcript.json")
            link.create_system = 3
            link.external_attr = (stat.S_IFLNK | 0o777) << 16
            target.writestr(link, "/tmp/synthetic-target")
        with self.assertRaisesRegex(PackageError, "regular file"):
            self.read(self.altered(symlink))

    def test_duplicate_zip_member_rejected(self):
        def duplicate(entries, target):
            for name, content in entries.items():
                target.writestr(name, content)
            with warnings.catch_warnings():
                warnings.simplefilter("ignore", UserWarning)
                target.writestr("transcript.json", entries["transcript.json"])
        with self.assertRaisesRegex(PackageError, "duplicate"):
            self.read(self.altered(duplicate))

    def test_oversized_entry_rejected_before_parsing(self):
        with patch.dict(LIMITS, {"transcript.json": 20}):
            with self.assertRaisesRegex(PackageError, "size limit"):
                self.read()


if __name__ == "__main__":
    unittest.main()

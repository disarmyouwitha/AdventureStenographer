import importlib.util
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest


path = Path(__file__).resolve().parents[2] / "deploy/gandi/atlas-publisher.py"
spec = importlib.util.spec_from_file_location("atlas_publisher", path)
publisher = importlib.util.module_from_spec(spec)
spec.loader.exec_module(publisher)


class AtlasPublisherTests(unittest.TestCase):
    def test_snapshot_rejects_links(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / "source"
            source.mkdir()
            private = root / "private"
            private.write_text("private")
            (source / "copied").symlink_to(private)
            with self.assertRaises(publisher.PublishError):
                publisher.copy_tree(source, root / "symlink-snapshot")
            (source / "copied").unlink()
            (source / "copied").hardlink_to(private)
            with self.assertRaises(publisher.PublishError):
                publisher.copy_tree(source, root / "hardlink-snapshot")

    def test_entry_switches_after_assets_and_preserves_previous_release(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            dist, document = root / "dist", root / "public"
            revision, previous = "atlas-0123456789abcdef", "atlas-0000000000000000"
            for base, release in ((dist, revision), (document, previous)):
                (base / release).mkdir(parents=True)
                (base / release / "app.js").write_text(release)
                (base / "index.html").write_text(f'<script src="{release}/app.js"></script>')

            def fail_before_switch():
                self.assertTrue((document / revision / "app.js").is_file())
                self.assertIn(previous, (document / "index.html").read_text())
                raise publisher.PublishError("cancelled")

            with self.assertRaisesRegex(publisher.PublishError, "cancelled"):
                publisher.install_release(dist, document, fail_before_switch)
            self.assertIn(previous, (document / "index.html").read_text())
            self.assertEqual(publisher.install_release(dist, document, lambda: None), revision)
            self.assertIn(revision, (document / "index.html").read_text())
            self.assertTrue((document / previous / "app.js").is_file())
            (dist / revision / "app.js").write_text("collision")
            with self.assertRaisesRegex(publisher.PublishError, "immutable"):
                publisher.install_release(dist, document, lambda: None)

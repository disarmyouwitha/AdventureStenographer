import asyncio
from contextlib import closing
from http.client import HTTPConnection
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event, Thread
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from .chat import Archivist, update_response
from .corpus import refresh_corpus
from .research import research
from ..web.library import Missing
from ..web.server import LocalServer


class ArchivistTests(unittest.TestCase):
    def test_corpus_reuses_exports_and_publishes_only_complete_refreshes(self):
        session = {"id": "session-1", "run_id": "run-1", "title": "Session 1", "transcript_sha256": "old"}
        second = session | {"id": "session-2"}
        sessions = [session, second]
        reads = []
        artifact = {"version": ("recap", 1), "data": b"# Recap"}
        snapshot = {"version": "approved", "entities": [{"id": "person", "name": "Person", "type": "character",
                                                                               "aliases": [], "evidence": []}], "statements": [],
                    "history": [], "provenance": {"person": {"introduced_in_session": 1}}}

        def transcript(ident):
            reads.append(ident)
            record = next(row for row in sessions if row["id"] == ident)
            return record | {"segments": [{"id": "line-1", "start_ms": 1000, "text": record["transcript_sha256"]}]}

        library = SimpleNamespace(sessions=lambda **_: sessions, transcript=transcript)
        campaign = SimpleNamespace(world=lambda: snapshot)
        analysis = SimpleNamespace(
            output_version=lambda row, name: artifact["version"] if (row["id"], name) == ("session-1", "session.md") else None,
            output=lambda _row, _name: artifact["data"],
        )
        with TemporaryDirectory() as root:
            directory = Path(root) / "corpus"
            generation, version = refresh_corpus(directory, library, campaign, analysis)
            self.assertEqual(version, "approved")
            self.assertEqual(json.loads((generation / "campaign.json").read_text()), snapshot)
            self.assertIn("[00:00:01.000] [line-1]", (generation / "transcripts/session-1.txt").read_text())
            self.assertEqual(reads, ["session-1", "session-2"])
            self.assertEqual(refresh_corpus(directory, library, campaign, analysis), (generation, version))
            self.assertEqual(reads, ["session-1", "session-2"])
            preserved_inode = (generation / "transcripts/session-2.txt").stat().st_ino
            lite_profile = "world-lite/entities/characters/person.md"
            preserved_profile_inode = (generation / lite_profile).stat().st_ino
            self.assertIn("Person", (generation / lite_profile).read_text())

            session.update(run_id="run-2", transcript_sha256="new")
            snapshot["version"] = "approved-again"
            artifact.update(version=("recap", 2), data=None)
            with self.assertRaises(RuntimeError):
                refresh_corpus(directory, library, campaign, analysis)
            self.assertEqual((directory / "current").resolve(), generation)
            self.assertIn("old", (generation / "transcripts/session-1.txt").read_text())

            reads.clear()
            artifact["data"] = b"# Updated recap"
            current, version = refresh_corpus(directory, library, campaign, analysis)
            self.assertEqual(version, "approved-again")
            self.assertEqual(reads, ["session-1"])
            self.assertIn("new", (current / "transcripts/session-1.txt").read_text())
            self.assertEqual((current / "transcripts/session-2.txt").stat().st_ino, preserved_inode)
            self.assertEqual((current / "analysis/session-1-session.md").read_bytes(), b"# Updated recap")
            self.assertEqual((current / lite_profile).stat().st_ino, preserved_profile_inode)
            self.assertFalse(generation.exists())

            sessions.remove(second)
            artifact["version"] = None
            current, _ = refresh_corpus(directory, library, campaign, analysis)
            self.assertFalse((current / "transcripts/session-2.txt").exists())
            self.assertFalse((current / "analysis/session-1-session.md").exists())

    def test_corpus_versions_atlas_and_only_listed_drawings(self):
        world = {"version": "approved", "entities": [], "statements": [], "history": [], "provenance": {}}
        campaign = SimpleNamespace(world=lambda: world)
        library = SimpleNamespace(sessions=lambda **_: [])
        with TemporaryDirectory() as directory:
            root = Path(directory)
            maps = root / "campaign-maps"
            maps.mkdir()
            atlas = maps / "atlas.json"
            atlas.write_text('{"maps":[{"id":"harbor","rotation":-90}]}')
            drawing = maps / "harbor.jpg"
            drawing.write_bytes(b"first image")
            (maps / "unlisted.jpg").write_bytes(b"private draft")
            (maps / "linked.jpg").symlink_to(maps / "unlisted.jpg")
            generation, version = refresh_corpus(root / "corpus", library, campaign, None, maps_dir=maps)
            self.assertEqual(version, "approved")
            self.assertEqual((generation / "maps" / atlas.name).read_bytes(), atlas.read_bytes())
            self.assertEqual((generation / "maps" / drawing.name).read_bytes(), b"first image")
            self.assertEqual({path.name for path in (generation / "maps").iterdir()}, {"atlas.json", drawing.name})
            self.assertEqual(refresh_corpus(root / "corpus", library, campaign, None, maps_dir=maps),
                             (generation, version))

            drawing.write_bytes(b"second image")
            next_generation, next_version = refresh_corpus(root / "corpus", library, campaign, None, maps_dir=maps)
            self.assertEqual(next_version, version)
            self.assertNotEqual(next_generation, generation)
            self.assertEqual((next_generation / "maps" / drawing.name).read_bytes(), b"second image")

            atlas.write_text('{"maps":[{"id":"linked"}]}')
            revised, _ = refresh_corpus(root / "corpus", library, campaign, None, maps_dir=maps)
            self.assertEqual({path.name for path in (revised / "maps").iterdir()}, {"atlas.json"})

    def test_history_is_private_and_reload_resumes_thread(self):
        with TemporaryDirectory() as root:
            directory = Path(root) / "chats"
            requests = []
            started = Event()
            finished = Event()

            async def run(workbench, _corpus, _home, thread, question, stopped, save, emit, **_options):
                requests.append((thread, question, workbench))
                self.assertEqual(_options.get("world_lite", False), question != "Legacy follow-up")
                note = workbench / "notes.json"
                if thread is None:
                    self.assertFalse(note.exists())
                    note.write_text('{"source": "synthetic"}')
                    save("sdk-thread")
                else:
                    self.assertEqual(json.loads(note.read_text()), {"source": "synthetic"})
                emit("item/agentMessage/delta", {"delta": "Answer"})
                if question == "First question":
                    started.set()
                    while not stopped.is_set():
                        await asyncio.sleep(.01)
                    return "stopped"
                return "completed"

            def make_archivist():
                return Archivist(directory, Path(root) / "codex", None, None, None)

            with (patch("stenographer.archivist.chat.refresh_corpus", return_value=(Path(root) / "corpus", "v1")),
                  patch("stenographer.archivist.chat.research", run)):
                archivist = make_archivist()
                ident = archivist.send("dm", {"message": "First question"})["id"]
                self.assertTrue(started.wait(2))
                self.assertEqual(json.loads(archivist.get("dm", ident))["messages"][-1]["text"], "Answer")
                with self.assertRaises(Missing):
                    archivist.get("other", ident)
                original_save = Archivist._save

                def save(path, data):
                    original_save(path, data)
                    if data["messages"][-1]["status"] in {"stopped", "completed"}:
                        finished.set()

                with patch.object(Archivist, "_save", staticmethod(save)):
                    archivist.stop("dm", ident)
                    self.assertTrue(finished.wait(2))
                    reloaded = make_archivist()
                    self.assertEqual(reloaded.list("dm")[0]["id"], ident)
                    self.assertNotIn("thread_id", json.loads(reloaded.get("dm", ident)))
                    finished.clear()
                    reloaded.send("dm", {"id": ident, "message": "Follow-up"})
                    self.assertTrue(finished.wait(2))
                    workbench = reloaded._path("dm", ident).with_suffix(".workbench")
                    self.assertEqual(requests, [(None, "First question", workbench), ("sdk-thread", "Follow-up", workbench)])
                    last_reply = json.loads(reloaded.get("dm", ident))["messages"][-1]
                    self.assertEqual(last_reply["status"], "completed")
                    self.assertEqual(last_reply["campaign_version"], "v1")
                    finished.clear()
                    other = reloaded.send("dm", {"message": "Separate conversation"})["id"]
                    self.assertTrue(finished.wait(2))
                    self.assertNotEqual(requests[-1][2], workbench)
                    self.assertEqual(requests[-1][0], None)
                    self.assertEqual(workbench.stat().st_mode & 0o777, 0o700)
                    path = reloaded._path("dm", ident)
                    legacy = json.loads(path.read_text())
                    del legacy["research_source"]
                    reloaded._save(path, legacy)
                    finished.clear()
                    reloaded.send("dm", {"id": ident, "message": "Legacy follow-up"})
                    self.assertTrue(finished.wait(2))
                    self.assertEqual(requests[-1], ("sdk-thread", "Legacy follow-up", workbench))

    def test_generated_images_attach_only_new_files_to_their_turn(self):
        with TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            actor, stranger = "dm", "other"
            ident = "f" * 32
            thread = "af11841c-b401-438c-aed1-99ece1960529"
            home = root / "codex"
            outputs = home / "generated_images" / thread
            outputs.mkdir(parents=True)
            old_image = b"\x89PNG\r\n\x1a\nprior image"
            new_image = b"\x89PNG\r\n\x1a\nnew image"
            (outputs / "exec-52ffd2fb-b6f5-49b3-be24-d9783ba98391.png").write_bytes(old_image)
            # A different thread's output and symlink are never imported.
            private_thread = outputs.parent / "decf5bc2-93ab-41e3-a19f-3a33fc378f44"
            private_thread.mkdir()
            private_image = private_thread / "exec-6784133b-dcab-41a5-91ef-75aac24ae5dc.png"
            private_image.write_bytes(old_image)
            (outputs / private_image.name).symlink_to(private_image)

            def make_archivist():
                return Archivist(root / "chats", home, None, None, None)

            archivist = make_archivist()
            path = archivist._path(actor, ident)
            path.parent.mkdir()
            Archivist._save(path, {"id": ident, "title": "Synthetic image", "thread_id": thread, "messages": [
                {"role": "assistant", "status": "completed", "text": "Earlier reply."},
            ]})
            finished = Event()
            original_save = Archivist._save

            def save(path, data):
                original_save(path, data)
                if data["messages"][-1]["status"] == "completed" and len(data["messages"]) > 1:
                    finished.set()

            async def run(_workbench, _corpus, _home, resume_id, *_args, **_options):
                self.assertEqual(resume_id, thread)
                (outputs / "exec-2f787685-ffae-421c-b608-394c8f0caa77.png").write_bytes(new_image)
                return "completed"

            with (patch.object(Archivist, "_save", staticmethod(save)),
                  patch("stenographer.archivist.chat.refresh_corpus", return_value=(root / "corpus", "v1")),
                  patch("stenographer.archivist.chat.research", run)):
                archivist.send(actor, {"id": ident, "message": "Generate an image"})
                self.assertTrue(finished.wait(2))

            restored = make_archivist()
            messages = json.loads(restored.get(actor, ident))["messages"]
            self.assertNotIn("images", messages[0])
            self.assertEqual(messages[-1]["status"], "completed")
            key, = [metadata["id"] for metadata in messages[-1]["images"]]
            self.assertEqual(restored.image(actor, ident, key), (new_image, "image/png"))
            with self.assertRaises(Missing):
                restored.image(stranger, ident, key)
            restored.delete(actor, ident)
            self.assertFalse(path.with_suffix(".images").exists())

    def test_stream_is_read_only_and_requires_operator(self):
        with TemporaryDirectory() as root:
            workspace = Path(root)
            with LocalServer(0, SimpleNamespace(), data_dir=workspace) as server:
                server.archivist = Archivist(workspace / "chats", workspace / "codex", None, None, None)
                actor = "Local editor"
                ident = "f" * 32
                data = {"id": ident, "title": "Example", "updated_at": "now", "thread_id": "private",
                        "messages": [{"role": "assistant", "status": "completed", "text": "Example"}]}
                path = server.archivist._path(actor, ident)
                path.parent.mkdir()
                server.archivist._save(path, data)
                thread = Thread(target=server.serve_forever, kwargs={"poll_interval": .01}, daemon=True)
                thread.start()
                route = f"/api/archivist/{ident}/events"

                def get():
                    with closing(HTTPConnection(*server.server_address, timeout=3)) as connection:
                        connection.request("GET", route)
                        response = connection.getresponse()
                        return response.status, response.getheader("Content-Type"), response.read()

                try:
                    status, mime, body = get()
                    self.assertEqual((status, mime), (200, "text/event-stream; charset=utf-8"))
                    self.assertTrue(body.startswith(b"data: "))
                    self.assertNotIn(b"thread_id", body)
                    with patch("stenographer.web.server.Handler.browser_user", return_value=("member", "member")):
                        self.assertEqual(get()[0], 403)
                finally:
                    server.shutdown()
                    thread.join()

    def test_reconnected_stream_receives_current_research_progress(self):
        with TemporaryDirectory() as root:
            directory = Path(root)
            with LocalServer(0, SimpleNamespace(), data_dir=directory) as server:
                archivist = Archivist(directory / "chats", directory / "codex", None, None, None)
                server.archivist = archivist
                ident = "f" * 32
                path = archivist._path("Local editor", ident)
                stopped = Event()
                reply = {"role": "assistant", "status": "running", "text": "", "activity": []}
                archivist.active = (path, {"id": ident, "messages": [reply]}, stopped)
                worker = Thread(target=server.serve_forever, kwargs={"poll_interval": .01}, daemon=True)
                worker.start()

                def first_snapshot():
                    with closing(HTTPConnection(*server.server_address, timeout=3)) as connection:
                        connection.request("GET", f"/api/archivist/{ident}/events")
                        with connection.getresponse() as response:
                            self.assertEqual(response.status, 200)
                            return json.loads(response.readline().removeprefix(b"data: "))["messages"][0]

                try:
                    self.assertEqual(first_snapshot()["status"], "running")
                    with archivist.lock:
                        reply["activity"].append({"kind": "update", "text": "Still checking the evidence"})
                    self.assertFalse(stopped.is_set())
                    self.assertEqual(first_snapshot()["activity"][0]["text"], "Still checking the evidence")
                finally:
                    with archivist.lock:
                        reply["status"] = "completed"
                    server.shutdown()
                    worker.join()

    def test_stream_uses_only_reasoning_summaries(self):
        response = {"text": "", "activity": []}
        update_response(response, "item/reasoning/textDelta", {"delta": "private reasoning"})
        update_response(response, "item/reasoning/summaryTextDelta", {"delta": "Public summary"})
        self.assertEqual(response["summary"], "Public summary")
        self.assertEqual(response["text"], "")


class ResearchLifecycleTests(unittest.IsolatedAsyncioTestCase):
    async def run_research(self, scenario):
        stopped = Event()
        events = []
        calls = []
        loop = asyncio.get_running_loop()
        real_time = loop.time
        advance = 0

        class Codex:
            def __init__(self, _config):
                pass

            async def account(self):
                return SimpleNamespace(account=SimpleNamespace(root=SimpleNamespace(type="chatgpt")))

            async def thread_resume(self, ident, **options):
                calls.append(("resume", ident, options["cwd"]))
                return self

            async def turn(self, _prompt, *, effort, summary):
                calls.append(("effort", effort))
                return self

            async def stream(self):
                nonlocal advance
                try:
                    yield SimpleNamespace(method="item/started", payload={})
                    if scenario == "cancel":
                        stopped.set()
                        await asyncio.Event().wait()
                    if scenario == "failure":
                        raise ConnectionError("Provider disconnected")
                    advance = 301
                    await asyncio.sleep(0)
                    await asyncio.sleep(0)
                    yield SimpleNamespace(method="turn/completed", payload={"turn": {"status": "completed"}})
                finally:
                    calls.append("stream closed")

            async def interrupt(self):
                calls.append("interrupt")
                raise ConnectionError("Provider disconnected")

            async def close(self):
                calls.append("sdk closed")

        sdk = SimpleNamespace(AsyncCodex=Codex, ApprovalMode=SimpleNamespace(deny_all="never"))
        types = SimpleNamespace(ReasoningEffort=str, ReasoningSummary=str)
        with (patch.dict("sys.modules", {"openai_codex": sdk, "openai_codex.types": types}),
              patch("stenographer.archivist.research.sdk_config"),
              patch.object(loop, "time", lambda: real_time() + advance),
              patch.object(loop, "slow_callback_duration", 600),
              patch("builtins.print")):
            task = research(Path("/workbench"), Path("/corpus"), Path("/credentials"), "old-thread", "Question",
                            stopped, lambda _: self.fail("Should resume the thread"), lambda name, _: events.append(name))
            if scenario == "failure":
                with self.assertRaises(ConnectionError):
                    await task
                status = "failed"
            else:
                status = await task
        self.assertEqual(calls[:2], [("resume", "old-thread", "/workbench"), ("effort", "medium")])
        self.assertEqual(calls[-2:], ["stream closed", "sdk closed"])
        return status, events, calls

    async def test_turn_streams_past_the_old_deadline(self):
        status, events, _ = await self.run_research("long")
        self.assertEqual(status, "completed")
        self.assertEqual(events, ["item/started", "turn/completed"])

    async def test_failed_interrupt_still_closes_stream_and_sdk(self):
        status, _, calls = await self.run_research("cancel")
        self.assertEqual(status, "stopped")
        self.assertIn("interrupt", calls)

    async def test_provider_failure_closes_stream_and_sdk(self):
        await self.run_research("failure")

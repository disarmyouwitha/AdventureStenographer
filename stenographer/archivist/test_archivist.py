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
from .research import export_research
from ..web.library import Missing
from ..web.server import LocalServer


class ArchivistTests(unittest.TestCase):
    def test_export_only_research_material(self):
        session = {"id": "session-1", "run_id": "run-1", "title": "Session 1"}
        transcript = session | {"segments": [{"id": "line-1", "start_ms": 1000, "text": "Sample dialogue"}]}
        snapshot = {"version": "approved", "entities": [{"id": "person"}], "statements": [],
                    "history": [], "provenance": {"person": {"introduced_in_session": 1}}}
        library = SimpleNamespace(sessions=lambda: [session], transcript=lambda _id: transcript)
        campaign = SimpleNamespace(world=lambda: snapshot)
        analysis = SimpleNamespace(output=lambda _session, name: b"# Reviewed recap" if name == "session.md" else None)
        for mode in ("instant", "agentic"):
            with self.subTest(mode=mode), TemporaryDirectory() as root:
                workspace = Path(root)
                self.assertEqual(export_research(workspace, library, campaign, analysis, mode), "approved")
                self.assertEqual(json.loads((workspace / "campaign.json").read_text()), snapshot)
                self.assertIn("person", (workspace / "world-records.jsonl").read_text())
                self.assertEqual((workspace / "transcripts").exists(), mode == "agentic")
                if mode == "agentic":
                    self.assertIn("[00:00:01.000] [line-1]", (workspace / "transcripts/session-1.txt").read_text())
                    self.assertEqual(list((workspace / "analysis").iterdir())[0].name, "session-1-session.md")

    def test_history_is_private_and_reload_resumes_thread(self):
        with TemporaryDirectory() as root:
            directory = Path(root) / "chats"
            requests = []
            started = Event()
            finished = Event()

            async def run(_work, _home, thread, question, _mode, stopped, save, emit, **_options):
                requests.append((thread, question, _mode))
                if thread is None:
                    save("sdk-thread")
                emit("item/agentMessage/delta", {"delta": "Answer"})
                if question == "First question":
                    started.set()
                    while not stopped.is_set():
                        await asyncio.sleep(.01)
                    return "stopped"
                return "completed"

            def make_archivist():
                return Archivist(directory, Path(root) / "codex", None, None, None)

            with patch("stenographer.archivist.chat.export_research"), patch("stenographer.archivist.chat.research", run):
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
                    reloaded.send("dm", {"id": ident, "message": "Follow-up", "mode": "instant"})
                    self.assertTrue(finished.wait(2))
                    self.assertEqual(requests, [(None, "First question", "agentic"), ("sdk-thread", "Follow-up", "instant")])
                    self.assertEqual(json.loads(reloaded.get("dm", ident))["messages"][-1]["status"], "completed")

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

    def test_stream_uses_only_reasoning_summaries(self):
        response = {"text": "", "activity": []}
        update_response(response, "item/reasoning/textDelta", {"delta": "private reasoning"})
        update_response(response, "item/reasoning/summaryTextDelta", {"delta": "Public summary"})
        self.assertEqual(response["summary"], "Public summary")
        self.assertEqual(response["text"], "")

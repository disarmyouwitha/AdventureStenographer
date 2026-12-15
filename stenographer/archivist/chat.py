"""Private Archivist conversations, with one active research turn per server."""

import asyncio
from datetime import datetime, timezone
from hashlib import sha256
import json
from pathlib import Path
from threading import Event, Lock, Thread
from uuid import UUID, uuid4

from ..contracts.session_package import PackageError
from ..web.library import Conflict, Missing
from .corpus import refresh_corpus, write_json
from .research import ResearchLoginRequired, research

LIVE = {"running", "stopping"}
ANSWER_LIMIT = 48_000


class Archivist:
    def __init__(self, directory, codex_home, library, campaign, analysis, model=None):
        self.directory = Path(directory).expanduser().resolve()
        self.codex_home = Path(codex_home).expanduser().resolve()
        self.directory.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.library = library
        self.campaign = campaign
        self.analysis = analysis
        self.model = model
        self.lock = Lock()
        self.active = None

    def _owner(self, actor):
        return self.directory / sha256(actor.encode()).hexdigest()

    def _path(self, actor, ident):
        try:
            ident = UUID(ident).hex
        except (ValueError, TypeError, AttributeError) as error:
            raise Missing("This conversation was not found.") from error
        return self._owner(actor) / f"{ident}.json"

    def _read(self, path):
        if self.active and self.active[0] == path:
            return self.active[1]
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except FileNotFoundError as error:
            raise Missing("This conversation was not found.") from error
        if data["messages"] and data["messages"][-1]["status"] in LIVE:
            data["messages"][-1].update(status="stopped", error="The server restarted during this turn.")
        return data

    @staticmethod
    def _save(path, data):
        temporary = path.with_suffix(".partial")
        write_json(temporary, data)
        temporary.chmod(0o600)
        temporary.replace(path)

    def get(self, actor, ident):
        with self.lock:
            data = self._read(self._path(actor, ident))
            return json.dumps({key: value for key, value in data.items() if key != "thread_id"})

    def list(self, actor):
        with self.lock:
            rows = [self._read(path) for path in self._owner(actor).glob("*.json")]
            return [dict(id=row["id"], title=row["title"], updated_at=row["updated_at"])
                    for row in sorted(rows, key=lambda item: item["updated_at"], reverse=True)]

    def send(self, actor, request):
        prompt = request.get("message")
        if not isinstance(prompt, str) or not prompt.strip() or len(prompt) > 8_000:
            raise PackageError("Enter a question of up to 8,000 characters.")
        prompt = prompt.strip()
        ident = request.get("id") or uuid4().hex
        path = self._path(actor, ident)
        updated = datetime.now(timezone.utc).isoformat()
        with self.lock:
            if self.active is not None:
                raise Conflict("The Archivist is already researching a question.")
            if request.get("id"):
                data = self._read(path)
            else:
                path.parent.mkdir(mode=0o700, exist_ok=True)
                data = {"id": ident, "title": " ".join(prompt.split())[:80], "thread_id": None, "messages": []}
            response = {"role": "assistant", "text": "", "status": "running", "activity": []}
            data["messages"].extend([{"role": "user", "text": prompt, "status": "completed"}, response])
            data["updated_at"] = updated
            self._save(path, data)
            stopped = Event()
            self.active = (path, data, stopped)
        Thread(target=self._run, args=(path, data, response, prompt, stopped), daemon=True).start()
        return {"id": data["id"]}

    def stop(self, actor, ident):
        path = self._path(actor, ident)
        with self.lock:
            if self.active and self.active[0] == path:
                _, data, stopped = self.active
                stopped.set()
                data["messages"][-1]["status"] = "stopping"
            else:
                self._read(path)
        return {"id": ident}

    def _run(self, path, data, response, prompt, stopped):
        def save_thread(ident):
            with self.lock:
                data["thread_id"] = ident
                self._save(path, data)

        def emit(method, event):
            with self.lock:
                update_response(response, method, event)

        status, error = "failed", None
        try:
            corpus, version = refresh_corpus(self.directory / "corpus", self.library, self.campaign, self.analysis)
            if stopped.is_set():
                return
            workbench = path.with_suffix(".workbench")
            workbench.mkdir(mode=0o700, exist_ok=True)
            if workbench.resolve() != workbench:
                raise RuntimeError("The research workbench path changed.")
            with self.lock:
                response["campaign_version"] = version
                self._save(path, data)
            status = asyncio.run(research(workbench, corpus, self.codex_home, data["thread_id"], prompt,
                                          stopped, save_thread, emit, model=self.model))
            if status not in {"completed", "stopped"}:
                status, error = "failed", "Codex could not complete this turn. Try again from the conversation."
            elif status == "completed" and not response["text"]:
                status, error = "failed", "Codex finished without returning an answer."
        except ResearchLoginRequired:
            error = "The Archivist requires a signed-in ChatGPT Codex account."
        except Exception as failure:
            print(f"Archivist research failed ({type(failure).__name__}).", flush=True)
            error = "The Archivist could not complete the turn. Check the worker and try again."
        finally:
            with self.lock:
                response["status"] = "stopped" if stopped.is_set() else status
                if error and not stopped.is_set():
                    response["error"] = error
                try:
                    self._save(path, data)
                finally:
                    self.active = None


def update_response(response, method, event):
    item = event.get("item", {})
    if method == "item/agentMessage/delta":
        response["text"] = (response["text"] + event.get("delta", ""))[:ANSWER_LIMIT]
    elif method == "item/completed" and item.get("type") == "agentMessage":
        if item.get("phase") in (None, "final_answer"):
            response["text"] = item.get("text", "")[:ANSWER_LIMIT]
        elif item.get("text"):
            response["activity"] = (response["activity"] + [
                {"kind": "update", "text": item["text"][:2400]}])[-60:]
            response["text"] = ""
    elif method in {"item/started", "item/completed"} and item.get("type") == "commandExecution":
        activity = response["activity"]
        identifier = item.get("id")
        row = {"kind": "command", "id": identifier, "command": item.get("command", "")[:1200],
               "status": "completed" if method == "item/completed" else "running"}
        if method == "item/completed":
            row.update(output=(item.get("aggregatedOutput") or "")[:2400], exit_code=item.get("exitCode"))
        response["activity"] = ([entry for entry in activity if entry.get("id") != identifier] + [row])[-60:]
    elif method == "item/reasoning/summaryTextDelta":
        response["summary"] = (response.get("summary", "") + event.get("delta", ""))[:6000]
    elif method == "item/completed" and item.get("type") == "reasoning" and item.get("summary"):
        summary = item["summary"]
        if isinstance(summary, list) and all(isinstance(line, str) for line in summary):
            response["summary"] = "\n".join(summary)[:6000]

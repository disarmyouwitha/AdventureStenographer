"""Private Archivist conversations, with one active research turn per server."""

import asyncio
from datetime import datetime, timezone
from hashlib import sha256
from itertools import combinations
import json
from pathlib import Path
from shutil import rmtree
from threading import Event, Lock, Thread
from uuid import UUID, uuid4

from ..contracts.session_package import PackageError
from ..web.library import Conflict, Missing
from .corpus import refresh_corpus, write_json
from .research import ResearchLoginRequired, research

LIVE = {"running", "stopping"}
ANSWER_LIMIT = 48_000
SANCTUM_IDENTITIES = {"admin": "Admin", "player": "Player"}


class Archivist:
    def __init__(self, directory, codex_home, library, campaign, analysis, model=None, *, player_home=None, maps_dir=None):
        self.directory = Path(directory).expanduser().resolve()
        self.codex_home = Path(codex_home).expanduser().resolve()
        self.player_home = Path(player_home).expanduser().resolve() if player_home else None
        roots = [self.directory, self.codex_home]
        if self.player_home is not None:
            roots.append(self.player_home)
        if any(left.is_relative_to(right) or right.is_relative_to(left) for left, right in combinations(roots, 2)):
            raise ValueError("Use separate Archivist storage and Codex homes.")
        self.directory.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.library = library
        self.campaign = campaign
        self.analysis = analysis
        self.maps_dir = maps_dir
        self.model = model
        self.lock = Lock()
        self.active = None

    def _owner(self, actor):
        if self.player_home is not None and actor not in SANCTUM_IDENTITIES:
            raise Missing("This conversation was not found.")
        owner = self.directory / sha256(actor.encode()).hexdigest()
        if owner.resolve() != owner:
            raise RuntimeError("The Archivist account storage path changed.")
        return owner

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
            if path.is_symlink():
                raise FileNotFoundError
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
            rows = self._conversations(actor)
            return [dict(id=row["id"], title=row["title"], updated_at=row["updated_at"])
                    for row in sorted(rows, key=lambda item: item["updated_at"], reverse=True)]

    def _conversations(self, actor):
        return [self._read(path) for path in self._owner(actor).glob("*.json") if not path.is_symlink()]

    def export(self, actor):
        with self.lock:
            return {"conversations": [
                {key: chat[key] for key in ("id", "title", "updated_at")} | {
                    "messages": [{k: message[k] for k in ("role", "text", "status")}
                                 for message in chat["messages"]],
                }
                for chat in self._conversations(actor)
            ]}

    def delete(self, actor, ident):
        path = self._path(actor, ident)
        with self.lock:
            if self.active and self.active[0] == path:
                raise Conflict("Stop research before deleting this conversation.")
            self._read(path)
            workbench = path.with_suffix(".workbench")
            if workbench.exists():
                rmtree(workbench)
            path.unlink()
        return {"deleted": True}

    def send(self, actor, request):
        prompt = request.get("message")
        if not isinstance(prompt, str) or not prompt.strip() or len(prompt) > 8_000:
            raise PackageError("Enter a question of up to 8,000 characters.")
        prompt = prompt.strip()
        ident = request.get("id") or uuid4().hex
        path = self._path(actor, ident)
        updated = datetime.now(timezone.utc).isoformat()
        with self.lock:
            data = self._read(path) if request.get("id") else None
            if self.active is not None:
                raise Conflict("The Archivist is already researching a question.")
            if data is None:
                path.parent.mkdir(mode=0o700, exist_ok=True)
                data = {"id": ident, "title": " ".join(prompt.split())[:80], "thread_id": None, "messages": []}
            response = {"role": "assistant", "text": "", "status": "running", "activity": []}
            data["messages"].extend([{"role": "user", "text": prompt, "status": "completed"}, response])
            data["updated_at"] = updated
            self._save(path, data)
            stopped = Event()
            self.active = (path, data, stopped)
        Thread(target=self._run, args=(actor, path, data, response, prompt, stopped), daemon=True).start()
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

    def _run(self, actor, path, data, response, prompt, stopped):
        def save_thread(ident):
            with self.lock:
                data["thread_id"] = ident
                self._save(path, data)

        def emit(method, event):
            with self.lock:
                update_response(response, method, event)

        status, error = "failed", None
        try:
            corpus, version = refresh_corpus(self.directory / "corpus", self.library, self.campaign,
                                             self.analysis, maps_dir=self.maps_dir)
            if stopped.is_set():
                return
            workbench = path.with_suffix(".workbench")
            workbench.mkdir(mode=0o700, exist_ok=True)
            if workbench.resolve() != workbench:
                raise RuntimeError("The research workbench path changed.")
            with self.lock:
                response["campaign_version"] = version
                self._save(path, data)
            home = self.player_home if actor == "player" and self.player_home is not None else self.codex_home
            denied = ()
            if self.player_home is not None:
                other = "player" if actor == "admin" else "admin"
                other_home = self.player_home if other == "player" else self.codex_home
                denied = (self._owner(other), other_home)
            status = asyncio.run(research(workbench, corpus, home, data["thread_id"], prompt,
                                          stopped, save_thread, emit, model=self.model, denied=denied))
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

"""Private Archivist conversations, with one active research turn per server."""

import asyncio
from datetime import datetime, timezone
from hashlib import sha256
from itertools import combinations
import json
from pathlib import Path
from shutil import disk_usage, rmtree
from tempfile import NamedTemporaryFile
from threading import Event, Lock, Thread
from uuid import UUID, uuid4

from ..contracts.session_package import PackageError
from ..web.library import Conflict, Missing
from .attachments import MAX_ATTACHMENTS, MAX_CONVERSATION_BYTES, MAX_OWNER_BYTES, check_upload
from .corpus import refresh_corpus, write_json
from .generated import generated_files, image_directory, publish_images
from .research import ResearchLoginRequired, research
from .workshop import capture_draft

LIVE = {"running", "stopping"}
ANSWER_LIMIT = 48_000
SANCTUM_IDENTITIES = {"admin": "Admin", "player": "Player"}


class Archivist:
    def __init__(self, directory, codex_home, library, campaign, analysis, model=None, *,
                 player_home=None, maps_dir=None, admin_alias=None, atlas=None):
        self.directory = Path(directory).expanduser().resolve()
        self.codex_home = Path(codex_home).expanduser().resolve()
        self.player_home = Path(player_home).expanduser().resolve() if player_home else None
        roots = [self.directory, self.codex_home]
        if self.player_home is not None:
            roots.append(self.player_home)
        self.atlas = tuple(Path(path).expanduser().resolve() for path in atlas) if atlas else None
        if self.atlas is not None:
            if self.player_home is None or not self.atlas[0].is_dir():
                raise ValueError("Atlas editing requires DM Sanctum and an existing Atlas checkout.")
            roots.extend(self.atlas)
        if any(left.is_relative_to(right) or right.is_relative_to(left) for left, right in combinations(roots, 2)):
            raise ValueError("Use separate Archivist storage and Codex homes.")
        self.directory.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.library = library
        self.campaign = campaign
        self.analysis = analysis
        self.maps_dir = maps_dir
        self.admin_alias = admin_alias.casefold() if admin_alias else None
        self.model = model
        self.lock = Lock()
        self.active = None

    def _owner(self, actor, *, account=None):
        if self.player_home is not None and actor not in SANCTUM_IDENTITIES:
            raise Missing("This conversation was not found.")
        owner = self.directory / sha256(actor.encode()).hexdigest()
        if actor == "admin" and account and account == self.admin_alias:
            account = "admin"
        if account is not None and account != actor:
            owner = owner / sha256(account.encode()).hexdigest()
        if owner.resolve() != owner:
            raise RuntimeError("The Archivist account storage path changed.")
        return owner

    def _path(self, actor, ident, *, account=None):
        try:
            ident = UUID(ident).hex
        except (ValueError, TypeError, AttributeError) as error:
            raise Missing("This conversation was not found.") from error
        return self._owner(actor, account=account) / f"{ident}.json"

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

    def get(self, actor, ident, *, account=None):
        with self.lock:
            data = self._read(self._path(actor, ident, account=account))
            return json.dumps({key: value for key, value in data.items() if key != "thread_id"})

    def list(self, actor, *, account=None):
        with self.lock:
            rows = self._conversations(actor, account=account)
            return [dict(id=row["id"], title=row["title"], updated_at=row["updated_at"])
                    for row in sorted(rows, key=lambda item: item["updated_at"], reverse=True)]

    def _conversations(self, actor, *, account=None):
        return [self._read(path) for path in self._owner(actor, account=account).glob("*.json") if not path.is_symlink()]

    def export(self, actor, *, account=None):
        with self.lock:
            return {"conversations": [
                {key: chat[key] for key in ("id", "title", "updated_at")} | {
                    "messages": [{k: message[k] for k in ("role", "text", "status")}
                                 for message in chat["messages"]],
                }
                for chat in self._conversations(actor, account=account)
            ]}

    @staticmethod
    def _uploads(path):
        directory = path.with_suffix(".uploads")
        if directory.resolve() != directory:
            raise RuntimeError("The Archivist attachment path changed.")
        return directory

    def upload(self, actor, ident, name, body, *, account=None):
        safe_name = check_upload(name, body)
        path = self._path(actor, ident or uuid4().hex, account=account)
        with self.lock:
            if self.active and self.active[0] == path:
                raise Conflict("Wait for the current research to finish before attaching files.")
            data = self._read(path) if ident else {
                "id": path.stem, "title": "New conversation", "thread_id": None, "messages": [],
                "research_source": "world-lite",
            }
            files = data.setdefault("attachments", [])
            if (len(files) >= MAX_ATTACHMENTS
                    or sum(entry["size"] for entry in files) + len(body) > MAX_CONVERSATION_BYTES):
                raise Conflict("A conversation can hold up to 10 attachments and 40 MB total.")
            used = sum(file.stat().st_size for file in path.parent.glob("*.uploads/*")
                       if file.is_file() and not file.is_symlink())
            if used + len(body) > MAX_OWNER_BYTES or disk_usage(self.directory).free < (2 << 30) + len(body):
                raise Conflict("There isn’t enough storage available for this attachment.")
            key = uuid4().hex
            directory = self._uploads(path)
            path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            directory.mkdir(mode=0o700, exist_ok=True)
            stored = directory / f"{key}-{safe_name}"
            entry = {"id": key, "name": name, "size": len(body), "filename": stored.name}
            with NamedTemporaryFile(dir=directory, prefix=".upload-", delete=False) as out:
                temporary = Path(out.name)
                try:
                    out.write(body)
                    out.flush()
                    temporary.replace(stored)
                    files.append(entry)
                    data["updated_at"] = datetime.now(timezone.utc).isoformat()
                    self._save(path, data)
                except BaseException:
                    stored.unlink(missing_ok=True)
                    raise
                finally:
                    temporary.unlink(missing_ok=True)
        return {"id": data["id"]}

    def attachment(self, actor, ident, key, *, account=None):
        path = self._path(actor, ident, account=account)
        with self.lock:
            data = self._read(path)
            for entry in data.get("attachments", []):
                if entry["id"] == key:
                    file = self._uploads(path) / entry["filename"]
                    if not file.is_symlink() and file.is_file():
                        return file.read_bytes(), entry["filename"].split("-", 1)[1]
        raise Missing("This attachment was not found.")

    def image(self, actor, ident, key, *, account=None):
        path = self._path(actor, ident, account=account)
        with self.lock:
            data = self._read(path)
            for message in data["messages"]:
                for image in message.get("images", []):
                    if image["id"] != key:
                        continue
                    file = image_directory(path) / image["filename"]
                    if file.is_file() and not file.is_symlink():
                        return file.read_bytes(), image["mime"]
        raise Missing("This image was not found.")

    def workshop_draft(self, actor, ident, turn, *, account=None):
        if self.player_home is None or actor != "admin" or type(turn) is not int or turn < 0:
            raise Missing("Draft not found.")
        path = self._path(actor, ident, account=account)
        with self.lock:
            messages = self._read(path)["messages"]
            if turn >= len(messages):
                raise Missing("Draft not found.")
            message = messages[turn]
            if message["role"] != "assistant" or message["status"] != "completed" or not message.get("draft"):
                raise Missing("Draft not found.")
            image = None
            for item in reversed(message.get("images", [])):
                file = image_directory(path) / item["filename"]
                if not file.is_symlink() and file.is_file():
                    image = file.read_bytes(), item["mime"]
                    break
            return path.stem, message["draft"], image

    def delete(self, actor, ident, *, account=None):
        path = self._path(actor, ident, account=account)
        with self.lock:
            if self.active and self.active[0] == path:
                raise Conflict("Stop research before deleting this conversation.")
            self._read(path)
            for directory in (path.with_suffix(".workbench"), self._uploads(path), image_directory(path)):
                if directory.exists():
                    rmtree(directory)
            path.unlink()
        return {"deleted": True}

    def send(self, actor, request, *, account=None):
        prompt = request.get("message")
        if not isinstance(prompt, str) or not prompt.strip() or len(prompt) > 8_000:
            raise PackageError("Enter a question of up to 8,000 characters.")
        prompt = prompt.strip()
        ident = request.get("id") or uuid4().hex
        path = self._path(actor, ident, account=account)
        updated = datetime.now(timezone.utc).isoformat()
        with self.lock:
            data = self._read(path) if request.get("id") else None
            if self.active is not None:
                raise Conflict("The Archivist is already researching a question.")
            if data is None:
                path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
                data = {"id": ident, "thread_id": None, "messages": [], "research_source": "world-lite"}
            if not data["messages"]:
                data["title"] = " ".join(prompt.split())[:80]
            response = {"role": "assistant", "text": "", "status": "running", "activity": []}
            data["messages"].extend([{"role": "user", "text": prompt, "status": "completed"}, response])
            data["updated_at"] = updated
            self._save(path, data)
            stopped = Event()
            self.active = (path, data, stopped)
        Thread(target=self._run, args=(actor, path, data, response, prompt, stopped), daemon=True).start()
        return {"id": data["id"]}

    def stop(self, actor, ident, *, account=None):
        path = self._path(actor, ident, account=account)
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
            research_options = {"uploads": self._uploads(path)} if data.get("attachments") else {}
            if data.get("research_source") == "world-lite":
                research_options["world_lite"] = True
            workshop = self.player_home is not None and actor == "admin"
            if workshop:
                research_options["dm_workshop"] = True
            if self.atlas is not None:
                if workshop:
                    research_options["atlas"] = self.atlas
                else:
                    denied += self.atlas
            previous_images = generated_files(home, data["thread_id"])
            status = asyncio.run(research(workbench, corpus, home, data["thread_id"], prompt,
                                          stopped, save_thread, emit, model=self.model, denied=denied, **research_options))
            if status == "completed":
                new_images = generated_files(home, data["thread_id"]) - previous_images
                with self.lock:
                    publish_images(path, response, sorted(new_images))
                    if workshop:
                        capture_draft(response)
            if status not in {"completed", "stopped"}:
                status, error = "failed", "Codex could not complete this turn. Try again from the conversation."
            elif status == "completed" and not (response["text"] or response.get("images") or response.get("draft")):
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
    elif (method in {"item/started", "item/completed"} and item.get("type") == "mcpToolCall"
          and item.get("server") == "world_atlas" and item.get("tool") == "publish_atlas"):
        identifier = item.get("id")
        running = method == "item/started"
        content = (item.get("result") or {}).get("content", [])
        output = ("\n".join(part.get("text", "") for part in content if part.get("type") == "text")
                  or (item.get("error") or {}).get("message", ""))[:2400]
        row = {"kind": "command", "id": identifier, "command": "Publish World Atlas",
               "status": "running" if running else "completed", "output": output}
        response["activity"] = ([entry for entry in response["activity"] if entry.get("id") != identifier] + [row])[-60:]
        if running:
            response["activity"] = (response["activity"] + [
                {"kind": "update", "text": "Building and testing the World Atlas…"}])[-60:]
    elif method == "item/reasoning/summaryTextDelta":
        response["summary"] = (response.get("summary", "") + event.get("delta", ""))[:6000]
    elif method == "item/completed" and item.get("type") == "reasoning" and item.get("summary"):
        summary = item["summary"]
        if isinstance(summary, list) and all(isinstance(line, str) for line in summary):
            response["summary"] = "\n".join(summary)[:6000]

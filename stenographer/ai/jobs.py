"""A durable, separately leased queue for editorial and World AI work."""

from contextlib import closing
import json
from time import time
from uuid import uuid4

from .contracts import (AI_CONTEXT_LIMIT, AI_RESULT_LIMIT, ERROR_CODES, FIXTURE_CONFIG, FULL_PROMPT_VERSIONS,
                        FULL_RESULT_COUNT, PROMPT_VERSIONS, PROVIDER_TASKS, SCHEMA_VERSION, task_name)
from .editorial import current_editorial_line, editorial_contexts, editorial_source, stage_editorial
from .full_review import cleanup_actor, complete_review, decide_review, review_items
from ..contracts.session_package import PackageError
from ..web.library import Conflict, Missing, now, require_id, required_revision
from ..world.model import World, choice, text
from ..world.semantic import Semantic, digest, encode


LEASE_SECONDS = 120
MAX_EXPIRIES = 3
PUBLIC_JOB_FIELDS = """id, batch_id, session_id, task, provider, model, status, attempts, world_run_id,
                       error_code, created_at, updated_at"""


class AIJobs:
    def __init__(self, library, configuration=None):
        self.library = library
        self.semantic = Semantic(World(library))
        self.configuration = FIXTURE_CONFIG if configuration is None else configuration
        self.tasks = PROVIDER_TASKS[self.configuration["provider"]]

    def enqueue(self, data):
        task = task_name(data.get("task"))
        session_id = require_id(data.get("session_id"))
        config = self.configuration
        if task not in self.tasks or data.get("configuration", config) != config:
            raise PackageError("Choose a task supported by the configured AI provider.")
        full = config["provider"] == "codex"
        prompt = (FULL_PROMPT_VERSIONS if full else PROMPT_VERSIONS)[task]
        batch = str(uuid4())
        scheduled = []
        with closing(self.library.connect()) as db, db:
            expected = data.get("expected_source")
            if expected is not None and expected != self.library.transcript_version(db, session_id):
                raise Conflict("The selected transcript changed. Reload the transcript before queuing work.")
            if task == "proofread":
                contexts = editorial_contexts(db, self.library.campaign_id, session_id,
                                              data.get("first_segment"), data.get("last_segment"), full=full)
            else:
                context = self.semantic._context(db, session_id, data.get("segment_ids"), full=full)
                contexts = [{**context, "context_digest": digest(context)}]
            for context in contexts:
                if full and task == "proofread":
                    context["source_version"] = self.library.transcript_version(db, session_id)
                if full and len(json.dumps(context, ensure_ascii=False, separators=(",", ":")).encode()) > AI_CONTEXT_LIMIT:
                    raise PackageError("The full transcript and campaign context exceed the AI input budget.")
                snapshot = {"schema_version": SCHEMA_VERSION, "prompt_version": prompt, "context": context}
                signature = digest([task, config, snapshot])
                prior = db.execute("SELECT id, batch_id, status FROM ai_jobs WHERE signature=?", (signature,)).fetchone()
                if prior is not None:
                    scheduled.append(dict(prior))
                    continue
                ident = str(uuid4())
                created = now()
                db.execute("""INSERT INTO ai_jobs(id, batch_id, session_id, task, signature, snapshot, provider, model,
                                                  status, attempts, created_at, updated_at)
                              VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued', 0, ?, ?)""",
                           (ident, batch, session_id, task, signature, encode(snapshot), config["provider"], config["model"],
                            created, created))
                scheduled.append({"id": ident, "batch_id": batch, "status": "queued"})
        return scheduled

    def list(self):
        with closing(self.library.connect()) as db:
            return [dict(row) for row in db.execute(
                f"SELECT {PUBLIC_JOB_FIELDS} FROM ai_jobs ORDER BY created_at DESC, id LIMIT 200")]

    def detail(self, ident):
        ident = require_id(ident)
        with closing(self.library.connect()) as db:
            db.execute("BEGIN")
            row = db.execute(f"SELECT {PUBLIC_JOB_FIELDS}, snapshot FROM ai_jobs WHERE id=?", (ident,)).fetchone()
            if row is None:
                raise Missing("This AI job was not found.")
            detail = dict(row)
            snapshot = json.loads(detail.pop("snapshot"))
            if snapshot["prompt_version"] == FULL_PROMPT_VERSIONS["proofread"]:
                detail["cleaned_lines"] = db.execute(
                    "SELECT count(*) FROM dialogue_revisions WHERE session_id=? AND actor=?",
                    (row["session_id"], cleanup_actor(ident))).fetchone()[0]
            detail.update(input_digest=digest(snapshot), schema_version=snapshot["schema_version"],
                          prompt_version=snapshot["prompt_version"],
                          context_revision=snapshot["context"]["context_revision"])
            suggestions = [dict(entry) for entry in db.execute(
                "SELECT * FROM ai_editorial WHERE job_id=? ORDER BY segment_id, id", (ident,),
            )]
            evidence_ids = set()
            for suggestion in suggestions:
                suggestion["evidence"] = json.loads(suggestion["evidence"])
                evidence_ids.update(entry["segment_id"] for entry in suggestion["evidence"])
                suggestion["patch"] = json.loads(suggestion["patch"])
            run_id = snapshot["context"]["run_id"]
            source = editorial_source(db, self.library, row["session_id"], run_id, evidence_ids)
            for suggestion in suggestions:
                suggestion["decisions"] = [
                    dict(decision) for decision in db.execute(
                        """SELECT revision, decision, actor, reason, applied_revision, decided_at
                           FROM ai_editorial_decisions WHERE suggestion_id=? ORDER BY revision DESC""",
                        (suggestion["id"],))]
                applied = suggestion["decisions"][0]["applied_revision"] if suggestion["status"] == "accepted" else None
                suggestion["source_changed"] = current_editorial_line(
                    source, suggestion["segment_id"], suggestion["evidence"], applied,
                ) is None
            return {**detail, "suggestions": suggestions}

    def claim(self, data):
        # Advertise capabilities explicitly, so a worker only receives inputs
        # for the provider and task it was started to handle.
        provider = data.get("provider")
        tasks = data.get("tasks")
        if provider != self.configuration["provider"] or not isinstance(tasks, list) or not 1 <= len(tasks) <= len(self.tasks):
            raise PackageError("Declare the configured provider and supported tasks.")
        tasks = sorted({task_name(task) for task in tasks})
        if not set(tasks).issubset(self.tasks):
            raise PackageError("Declare only tasks supported by the configured provider.")
        options = ", ".join("?" for _ in tasks)
        with closing(self.library.connect()) as db, db:
            instant = time()
            db.execute(f"""UPDATE ai_jobs SET status='failed', error_code='lease_expired', lease=NULL,
                           lease_expires=NULL, updated_at=? WHERE status='processing' AND lease_expires<=?
                           AND attempts>=? AND provider=? AND task IN ({options})""",
                       (now(), instant, MAX_EXPIRIES, provider, *tasks))
            row = db.execute(
                f"""SELECT id, task, provider, model, snapshot FROM ai_jobs
                    WHERE provider=? AND task IN ({options}) AND
                          (status='queued' OR (status='processing' AND lease_expires<=?))
                    ORDER BY created_at, id LIMIT 1""", (provider, *tasks, instant),
            ).fetchone()
            if row is None:
                return None
            lease = str(uuid4())
            db.execute("""UPDATE ai_jobs SET status='processing', lease=?, lease_expires=?,
                          attempts=attempts+1, error_code=NULL, updated_at=? WHERE id=?""",
                       (lease, instant + LEASE_SECONDS, now(), row["id"]))
            return {"id": row["id"], "task": row["task"], "provider": row["provider"], "model": row["model"],
                    "lease": lease, **json.loads(row["snapshot"])}

    @staticmethod
    def _leased(db, ident, lease, *, replay=False):
        row = db.execute("SELECT * FROM ai_jobs WHERE id=? AND lease=?",
                         (require_id(ident), require_id(lease))).fetchone()
        if row is not None and (row["status"] == "processing" and row["lease_expires"] > time()
                                or replay and row["status"] == "completed"):
            return row
        raise Conflict("This AI worker no longer has the job lease.")

    def heartbeat(self, ident, lease, _data):
        with closing(self.library.connect()) as db, db:
            self._leased(db, ident, lease)
            db.execute("UPDATE ai_jobs SET lease_expires=?, updated_at=? WHERE id=?",
                       (time() + LEASE_SECONDS, now(), ident))
        return {"status": "processing"}

    def fail(self, ident, lease, data):
        code = choice(data.get("code"), ERROR_CODES - {"lease_expired"})
        with closing(self.library.connect()) as db, db:
            self._leased(db, ident, lease)
            db.execute("""UPDATE ai_jobs SET status='failed', lease=NULL, lease_expires=NULL, error_code=?,
                          updated_at=? WHERE id=?""", (code, now(), ident))
        return {"status": "failed"}

    def complete(self, ident, lease, data):
        output = data.get("suggestions")
        if not isinstance(output, list) or len(output) > FULL_RESULT_COUNT or len(encode(output)) > AI_RESULT_LIMIT:
            raise PackageError("Invalid structured AI result.")
        checksum = digest(output)
        with closing(self.library.connect()) as db, db:
            row = self._leased(db, ident, lease, replay=True)
            if row["status"] == "completed":
                if checksum != row["result_digest"]:
                    raise Conflict("A different result was already recorded for this lease.")
                return {"status": "completed", "world_run_id": row["world_run_id"]}
            snapshot = json.loads(row["snapshot"])
            context, prompt = snapshot["context"], snapshot["prompt_version"]
            world_run, warning = None, None
            if row["task"] == "proofread":
                if prompt == FULL_PROMPT_VERSIONS["proofread"]:
                    if complete_review(db, self.library, ident, context, output):
                        warning = "partial_result"
                else:
                    stage_editorial(db, ident, context, output)
            else:
                extractor = f'{row["provider"]}/{row["model"]}/{prompt}'
                world_run = self.semantic.stage_in_transaction(db, context, extractor, output)
            db.execute("""UPDATE ai_jobs SET status='completed', result_digest=?, world_run_id=?,
                          lease_expires=NULL, error_code=?, updated_at=? WHERE id=?""",
                       (checksum, world_run, warning, now(), ident))
        return {"status": "completed", "world_run_id": world_run}

    def change_status(self, ident, action):
        action = choice(action, {"retry", "cancel"})
        states = ("failed",) if action == "retry" else ("queued", "processing")
        status = "queued" if action == "retry" else "cancelled"
        with closing(self.library.connect()) as db, db:
            row = db.execute("SELECT status FROM ai_jobs WHERE id=?", (require_id(ident),)).fetchone()
            if row is None:
                raise Missing("This AI job was not found.")
            if row["status"] not in states:
                raise Conflict("This AI job cannot change to the requested state.")
            db.execute("""UPDATE ai_jobs SET status=?, lease=NULL, lease_expires=NULL, error_code=NULL,
                          updated_at=? WHERE id=?""", (status, now(), ident))
        return {"status": status}

    def transcript_review(self, session_id, run_id):
        with closing(self.library.connect()) as db:
            db.execute("BEGIN")
            return review_items(db, self.library, session_id, run_id)

    def decide_attribution(self, data, actor):
        with closing(self.library.connect()) as db, db:
            return decide_review(db, self.library, self.semantic.world, data, actor)

    def decide_editorial(self, data, actor):
        ident, revision = require_id(data.get("id")), required_revision(data)
        decision = choice(data.get("decision"), {"deferred", "accepted", "rejected"})
        reason = data.get("reason", "")
        actor = text(actor, 120)
        if reason != "" or decision == "accepted":
            reason = text(reason, 1000)
        replacement = data.get("replacement")
        if replacement is not None and decision != "accepted":
            raise PackageError("Only an approved correction may have a replacement.")
        with closing(self.library.connect()) as db, db:
            row = db.execute("SELECT * FROM ai_editorial WHERE id=?", (ident,)).fetchone()
            if row is None:
                raise Missing("This proofreading suggestion was not found.")
            if row["revision"] != revision or row["status"] not in {"pending", "deferred"}:
                raise Conflict("Open the latest suggestion before deciding.")
            applied = None
            if decision == "accepted":
                applied = self._apply_patch(db, row, replacement, actor)
            revision += 1
            db.execute("UPDATE ai_editorial SET status=?, revision=? WHERE id=?", (decision, revision, ident))
            db.execute("INSERT INTO ai_editorial_decisions VALUES (?, ?, ?, ?, ?, ?, ?)",
                       (ident, revision, decision, actor, reason, applied, now()))
        return {"status": decision, "applied_revision": applied}

    def _apply_patch(self, db, row, replacement, actor):
        if row["kind"] != "word_correction":
            raise PackageError("Review the flagged speaker span in the Workshop.")
        evidence = json.loads(row["evidence"])
        source = editorial_source(db, self.library, row["session_id"], row["run_id"],
                                  {entry["segment_id"] for entry in evidence})
        current = current_editorial_line(source, row["segment_id"], evidence)
        if current is None or current[0] != row["source_revision"]:
            raise Conflict("The transcript line changed. Re-run proofreading for its current revision.")
        patch = json.loads(row["patch"])
        start, end = patch["start"], patch["end"]
        if current[1][start:end] != patch["original"]:
            raise Conflict("The proposed change no longer matches its source.")
        updated = patch["replacement"] if replacement is None else text(replacement, 160)
        if updated == patch["original"] or "\n" in updated or "\r" in updated:
            raise PackageError("Approve a changed phrase on the same line.")
        result = self.library.revise_dialogue_in_transaction(db, {
            "session_id": row["session_id"], "segment_id": row["segment_id"], "run_id": row["run_id"],
            "revision": current[0], "text": current[1][:start] + updated + current[1][end:],
        }, actor=actor)
        return result["revision"]

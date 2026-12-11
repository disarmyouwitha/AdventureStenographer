"""Run an AI provider as a separate loopback HTTP worker."""

import argparse
from pathlib import Path
import re
from threading import Event, Thread
from time import sleep
from urllib.parse import urlsplit

from .codex import CodexProofreader
from .contracts import AI_RESULT_LIMIT, AI_WORKER_API, PROMPT_VERSIONS, PROVIDER_TASKS, GenerationRequest, Provider
from .fixture import FixtureProvider
from ..worker.__main__ import Worker, WorkerError
from ..world.semantic import encode


class AIWorker(Worker):
    def __init__(self, server, token, provider: Provider, tasks):
        super().__init__(server, token)
        self.base = server.rstrip("/") + AI_WORKER_API
        self.provider, self.tasks = provider, tasks

    def keep_lease(self, job, finished):
        while not finished.wait(20):
            try:
                self.post("heartbeat", {}, job)
            except WorkerError:
                return

    def process_one(self):
        job = self.post("claim", {"provider": self.provider.name, "tasks": self.tasks})["job"]
        if not job:
            return False
        finished = Event()
        heartbeat = Thread(target=self.keep_lease, args=(job, finished), daemon=True)
        heartbeat.start()
        code = None
        try:
            request = GenerationRequest(task=job["task"], context=job["context"], model=job["model"],
                                        schema_version=job["schema_version"], prompt_version=job["prompt_version"])
            try:
                suggestions = self.provider.generate(request)
            except Exception:
                code = "provider_failed"
            if code is None:
                try:
                    result = {"suggestions": suggestions}
                    if len(encode(result)) > AI_RESULT_LIMIT or not isinstance(suggestions, list):
                        raise ValueError("Invalid provider result.")
                    self.post("complete", result, job)
                except (ValueError, TypeError):
                    code = "invalid_result"
                except WorkerError as error:
                    # A transport failure may have followed a successful commit.
                    # Leave the lease available for a retry rather than recording a false failure.
                    if error.status == 400:
                        code = "invalid_result"
                    elif error.status == 409:
                        code = "source_changed"
                    else:
                        raise
            if code:
                try:
                    self.post("fail", {"code": code}, job)
                except WorkerError as error:
                    if error.status != 409:
                        raise
        finally:
            finished.set()
            heartbeat.join()
        return True


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--server", required=True)
    parser.add_argument("--token-file", type=Path, required=True)
    parser.add_argument("--provider", choices=PROVIDER_TASKS, default="fixture")
    parser.add_argument("--task", action="append", choices=sorted(PROMPT_VERSIONS))
    parser.add_argument("--watch", action="store_true")
    args = parser.parse_args()
    try:
        address = urlsplit(args.server)
        valid = (address.hostname in {"127.0.0.1", "localhost", "::1"} and address.scheme == "http"
                 and address.username is None and address.path in {"", "/"} and not address.query and not address.fragment)
    except ValueError:
        valid = False
    if not valid:
        parser.error("Use the private loopback HTTP listener or its local SSH forward.")
    try:
        if args.token_file.stat().st_mode & 0o077:
            parser.error("Make the AI token file private (mode 0600).")
        token = args.token_file.read_text(encoding="utf-8").strip()
    except (OSError, UnicodeError):
        parser.error("Could not read the AI worker token file.")
    if not re.fullmatch(r"[A-Za-z0-9_-]{32,128}", token):
        parser.error("Use a valid AI worker token.")
    tasks = args.task or PROVIDER_TASKS[args.provider]
    if not set(tasks).issubset(PROVIDER_TASKS[args.provider]):
        parser.error("Choose tasks supported by the configured provider.")
    provider = CodexProofreader() if args.provider == "codex" else FixtureProvider()
    client = AIWorker(args.server, token, provider, list(tasks))
    try:
        while True:
            try:
                processed = client.process_one()
            except WorkerError:
                if not args.watch:
                    parser.exit(1, "The AI queue could not be reached or returned an error.\n")
                processed = False
            if not args.watch:
                return
            if not processed:
                sleep(3)
    except KeyboardInterrupt:
        return


if __name__ == "__main__":
    main()

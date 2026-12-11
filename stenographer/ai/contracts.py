"""Provider-neutral task definitions and structured generation boundary."""

from dataclasses import dataclass
import os
import re
from typing import Protocol

from ..contracts.session_package import PackageError


AI_WORKER_API = "/api/ai-worker/v1/jobs"
AI_RESULT_LIMIT = 2 * 1024 * 1024
AI_CONTEXT_LIMIT = 800_000
FULL_RESULT_COUNT = 2500
SCHEMA_VERSION = 1
PROMPT_VERSIONS = {"proofread": "proofread-v1", "extract": "extract-v1"}
ERROR_CODES = {"provider_failed", "invalid_result", "source_changed", "lease_expired"}
FIXTURE_CONFIG = {"provider": "fixture", "model": "fixture-v1"}
FULL_PROMPT_VERSIONS = {"proofread": "proofread-v2", "extract": "extract-v2"}
CODEX_CONFIG = {"provider": "codex", "model": "gpt-6.1-sol"}
PROVIDER_TASKS = {provider: tuple(PROMPT_VERSIONS) for provider in ("fixture", "codex")}


def valid_codex_model(model):
    return isinstance(model, str) and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,79}", model) is not None


def configured_codex():
    model = os.environ.get("STENOGRAPHER_CODEX_MODEL", CODEX_CONFIG["model"])
    if not valid_codex_model(model):
        raise ValueError("STENOGRAPHER_CODEX_MODEL must contain a Codex CLI model ID.")
    return {**CODEX_CONFIG, "model": model}


@dataclass(frozen=True)
class GenerationRequest:
    task: str
    context: dict
    schema_version: int
    prompt_version: str
    model: str

    def instructions(self):
        from .schema import prompt_for
        return prompt_for(self.task, self.prompt_version)

    def output_schema(self):
        from .schema import schema_for
        return schema_for(self.task, self.schema_version, self.prompt_version)


class Provider(Protocol):
    name: str

    def generate(self, request: GenerationRequest) -> list:
        """Return suggestion/proposal data. The caller validates and persists it."""
        ...


def task_name(value):
    if not isinstance(value, str) or value not in PROMPT_VERSIONS:
        raise PackageError("Choose proofreading or World extraction.")
    return value

"""Generate reviewable suggestions with the local Codex CLI."""

import json
import os
from pathlib import Path
import signal
import subprocess
from tempfile import TemporaryDirectory

from .contracts import AI_CONTEXT_LIMIT, AI_RESULT_LIMIT, CODEX_CONFIG, FULL_PROMPT_VERSIONS, PROVIDER_TASKS, valid_codex_model


def _codex_schema(value):
    if isinstance(value, list):
        return [_codex_schema(item) for item in value]
    if isinstance(value, dict):
        # The variants have disjoint kind values. The server still checks
        # evidence uniqueness and every other task-specific constraint.
        schema = {("anyOf" if key == "oneOf" else key): _codex_schema(item)
                  for key, item in value.items() if key not in {"uniqueItems", "$schema"}}
        if schema.get("type") == "object":
            properties = schema["properties"]
            for name in properties.keys() - set(schema["required"]):
                prop = properties[name]
                options = prop.get("anyOf", [prop])
                if {"type": "null"} not in options:
                    properties[name] = {"anyOf": [*options, {"type": "null"}]}
            schema["required"] = list(properties)
        return schema
    return value


def _omit_null_fields(value):
    if isinstance(value, dict):
        return {key: _omit_null_fields(item) for key, item in value.items() if item is not None}
    if isinstance(value, list):
        return [_omit_null_fields(item) for item in value]
    return value


class CodexProvider:
    name = CODEX_CONFIG["provider"]

    def generate(self, request):
        if request.task not in PROVIDER_TASKS[self.name] or not valid_codex_model(request.model):
            raise ValueError("Unsupported Codex task or model.")
        guidance = {
            "proofread": "Count exact-span offsets from the start of the target text, including spaces and punctuation.",
            "extract": "Use null for unused optional fields. Use only canonical IDs in the supplied context. "
                       "Use a short literal mention for each genuinely unresolved identity. "
                       "Do not output an ownership change for hypothetical, rumored or planned actions.",
        }
        full = request.prompt_version == FULL_PROMPT_VERSIONS[request.task]
        context = json.dumps(request.context, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
        if len(context.encode("utf-8")) > AI_CONTEXT_LIMIT:
            raise ValueError("The full context is too large.")
        extra = "" if full and request.task == "proofread" else guidance[request.task]
        prompt = f"{request.instructions()}\nReview only the supplied JSON. Do not use tools. {extra}\n\n{context}"
        with TemporaryDirectory(prefix="stenographer-codex-") as directory:
            root = Path(directory)
            schema = root / "schema.json"
            result = root / "result.json"
            schema.write_text(json.dumps(_codex_schema(request.output_schema())), encoding="utf-8")
            command = [
                "codex", "--ask-for-approval", "never", "exec", "--ignore-user-config", "--ephemeral",
                "--sandbox", "read-only", "--skip-git-repo-check", "--disable", "shell_tool",
                "--disable", "unified_exec", "--disable", "multi_agent", "-c", 'web_search="disabled"',
                "--output-schema", str(schema), "--output-last-message", str(result), "-",
            ]
            if request.model != "cli-default":
                command[-1:-1] = ["--model", request.model]
            process = subprocess.Popen(command, cwd=root, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL,
                                       stderr=subprocess.DEVNULL, text=True, encoding="utf-8", start_new_session=True)
            try:
                process.communicate(prompt, timeout=1200 if full else 150)
            finally:
                if process.poll() is None:
                    try:
                        os.killpg(process.pid, signal.SIGKILL)
                    except ProcessLookupError:
                        pass
                    process.wait()
            if process.returncode != 0:
                raise RuntimeError("Codex did not produce a result.")
            with result.open("rb") as stream:
                output = stream.read(AI_RESULT_LIMIT + 1)
            if len(output) > AI_RESULT_LIMIT:
                raise ValueError("Codex output exceeded the task result limit.")
            suggestions = json.loads(output)["suggestions"]
            return _omit_null_fields(suggestions) if request.task == "extract" else suggestions

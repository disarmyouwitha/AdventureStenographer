"""Generate proofreading suggestions with the local Codex CLI."""

import json
import os
from pathlib import Path
import signal
import subprocess
from tempfile import TemporaryDirectory

from .contracts import AI_RESULT_LIMIT, CODEX_CONFIG


def _codex_schema(value):
    if isinstance(value, list):
        return [_codex_schema(item) for item in value]
    if isinstance(value, dict):
        # The variants have disjoint kind values. The server still checks
        # evidence uniqueness and every other task-specific constraint.
        return {("anyOf" if key == "oneOf" else key): _codex_schema(item)
                for key, item in value.items() if key not in {"uniqueItems", "$schema"}}
    return value


class CodexProofreader:
    name = CODEX_CONFIG["provider"]

    def generate(self, request):
        if request.task != "proofread" or request.model != CODEX_CONFIG["model"]:
            raise ValueError("Unsupported Codex task or model.")
        prompt = (
            request.instructions()
            + "\nReview only the supplied JSON. Do not use tools. For any exact-span correction, count offsets "
              "from the start of the target text, including all spaces and punctuation.\n\n"
            + json.dumps(request.context, ensure_ascii=False, allow_nan=False)
        )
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
            process = subprocess.Popen(command, cwd=root, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL,
                                       stderr=subprocess.DEVNULL, text=True, encoding="utf-8", start_new_session=True)
            try:
                process.communicate(prompt, timeout=150)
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
                raise ValueError("Codex output exceeded the proofreading result limit.")
            return json.loads(output)["suggestions"]

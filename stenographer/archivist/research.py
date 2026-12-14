"""Build the read-only campaign corpus and run a Codex SDK conversation."""

import asyncio
import json
from pathlib import Path

from ..web.transcript_text import transcript_text

INSTRUCTIONS = Path(__file__).with_name("AGENTS.md")
MODES = {"instant": ("low", 45), "agentic": ("medium", 300)}


def write_json(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, allow_nan=False) + "\n", encoding="utf-8")


def export_research(workspace, library, campaign, analysis, mode):
    world = campaign.world()
    write_json(workspace / "campaign.json", world)
    with (workspace / "world-records.jsonl").open("w", encoding="utf-8") as index:
        for item in world["entities"] + world["statements"]:
            row = item | {"provenance": world.get("provenance", {}).get(item["id"])}
            index.write(json.dumps(row, ensure_ascii=False) + "\n")
    sessions = library.sessions()
    write_json(workspace / "sessions.json", sessions)
    if mode == "agentic":
        transcripts = workspace / "transcripts"
        transcripts.mkdir()
        artifacts = workspace / "analysis"
        artifacts.mkdir()
        for session in sessions:
            document = library.transcript(session["id"])
            if document is None or document["run_id"] != session["run_id"]:
                continue
            (transcripts / f"{session['id']}.txt").write_bytes(transcript_text(document))
            if analysis is None:
                continue
            for name in ("session.md", "campaign-changes.json"):
                try:
                    data = analysis.output(session, name)
                except (FileNotFoundError, ValueError):
                    continue
                if data is not None:
                    (artifacts / f"{session['id']}-{name}").write_bytes(data)
    (workspace / "AGENTS.md").write_bytes(INSTRUCTIONS.read_bytes())
    return world["version"]


def sdk_config(workspace, codex_home):
    from codex_cli_bin import bundled_codex_path, bundled_path_dir
    from openai_codex import CodexConfig

    readable = (workspace, bundled_codex_path().parent, bundled_path_dir())
    rules = ", ".join(f'{json.dumps(str(path))}="read"' for path in readable if path is not None)
    return CodexConfig(
        cwd=str(workspace),
        env={
            "CODEX_HOME": str(codex_home), "OPENAI_API_KEY": "", "CODEX_API_KEY": "",
            "OPENAI_BASE_URL": "", "CODEX_BASE_URL": "",
        },
        config_overrides=(
            'forced_login_method="chatgpt"', 'cli_auth_credentials_store="file"',
            'model_provider="openai"', 'approval_policy="never"', 'web_search="disabled"',
            'features.apps=false', 'features.plugins=false', 'features.multi_agent=false',
            'shell_environment_policy.inherit="none"', 'default_permissions="archivist"',
            'permissions.archivist.filesystem={":minimal"="read", '
            f'{rules}, {json.dumps(str(codex_home))}="deny"}}',
            'permissions.archivist.network.enabled=false',
        ),
    )


def event_data(event):
    payload = event.payload
    if hasattr(payload, "model_dump"):
        return payload.model_dump(by_alias=True, mode="json")
    return payload if isinstance(payload, dict) else {}


async def research(workspace, codex_home, thread_id, prompt, mode, stopped, save_thread, emit, *, model=None):
    from openai_codex import ApprovalMode, AsyncCodex
    from openai_codex.types import ReasoningEffort, ReasoningSummary

    effort, seconds = MODES[mode]
    options = {
        "cwd": str(workspace),
        "approval_mode": ApprovalMode.deny_all,
        "developer_instructions": INSTRUCTIONS.read_text(encoding="utf-8"),
    }
    if model:
        options["model"] = model
    async with asyncio.timeout(seconds):
        async with AsyncCodex(sdk_config(workspace, codex_home)) as codex:
            account = (await codex.account()).account
            if account is None or account.root.type != "chatgpt":
                raise PermissionError("Archivist requires a signed-in ChatGPT Codex account.")
            if stopped.is_set():
                return "stopped"
            if thread_id:
                thread = await codex.thread_resume(thread_id, **options)
            else:
                thread = await codex.thread_start(**options)
                save_thread(thread.id)
            if stopped.is_set():
                return "stopped"
            turn = await thread.turn(
                prompt, effort=ReasoningEffort(effort), summary=ReasoningSummary("auto"),
            )

            async def interrupt():
                while not stopped.is_set():
                    await asyncio.sleep(.2)
                await turn.interrupt()

            cancellation = asyncio.create_task(interrupt())
            status = "failed"
            try:
                async for event in turn.stream():
                    data = event_data(event)
                    if event.method == "turn/completed":
                        status = data.get("turn", {}).get("status") or "failed"
                    emit(event.method, data)
            finally:
                cancellation.cancel()
                await asyncio.gather(cancellation, return_exceptions=True)
            return "stopped" if stopped.is_set() or status == "interrupted" else status

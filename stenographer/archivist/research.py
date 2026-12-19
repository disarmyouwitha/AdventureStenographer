"""Build the read-only campaign corpus and run a Codex SDK conversation."""

import asyncio
import json
import sys
from contextlib import aclosing
from pathlib import Path

INSTRUCTIONS = Path(__file__).with_name("AGENTS.md")


class ResearchLoginRequired(PermissionError):
    """The SDK did not authenticate to a ChatGPT account."""


def sdk_config(workbench, corpus, codex_home, *, denied=(), uploads=None, atlas=None):
    from codex_cli_bin import bundled_codex_path, bundled_path_dir
    from openai_codex import CodexConfig

    readable = (corpus, bundled_codex_path().parent, bundled_path_dir(), uploads)
    filesystem = {str(path): "read" for path in readable if path is not None}
    filesystem[str(workbench)] = "write"
    mcp = ()
    if atlas is not None:
        source, publisher = atlas
        filesystem[str(source)] = "write"
        filesystem.update({path: "read" for path in ("/bin", "/usr/bin", "/usr/lib")})
        denied = (*denied, publisher)
        relay = INSTRUCTIONS.with_name("atlas_tool.py")
        mcp = (
            f'mcp_servers.world_atlas.command={json.dumps(sys.executable)}',
            f'mcp_servers.world_atlas.args={json.dumps(["-I", str(relay), str(publisher)])}',
            'mcp_servers.world_atlas.enabled_tools=["publish_atlas"]',
            'mcp_servers.world_atlas.tools.publish_atlas.approval_mode="approve"',
            'mcp_servers.world_atlas.tool_timeout_sec=600',
            'shell_environment_policy.set.PATH="/usr/bin:/bin"',
        )
    filesystem.update({str(path): "deny" for path in (codex_home, *denied)})
    rules = ", ".join(f"{json.dumps(path)}={json.dumps(access)}" for path, access in filesystem.items())
    return CodexConfig(
        cwd=str(workbench),
        env={
            "CODEX_HOME": str(codex_home), "CODEX_SQLITE_HOME": str(codex_home),
            "OPENAI_API_KEY": "", "CODEX_API_KEY": "",
            "OPENAI_BASE_URL": "", "CODEX_BASE_URL": "",
        },
        config_overrides=(
            'forced_login_method="chatgpt"', 'cli_auth_credentials_store="file"',
            'model_provider="openai"', 'approval_policy="never"', 'web_search="disabled"',
            'features.apps=false', 'features.plugins=false', 'features.multi_agent=false',
            'project_doc_max_bytes=0', f'projects.{json.dumps(str(workbench))}.trust_level="untrusted"',
            'shell_environment_policy.inherit="none"', 'default_permissions="archivist"',
            'permissions.archivist.filesystem={":minimal"="read", '
            f'{rules}}}',
            'permissions.archivist.network.enabled=false',
            *mcp,
        ),
    )


def event_data(event):
    payload = event.payload
    if hasattr(payload, "model_dump"):
        return payload.model_dump(by_alias=True, mode="json")
    return payload if isinstance(payload, dict) else {}


async def research(workbench, corpus, codex_home, thread_id, prompt, stopped, save_thread, emit, *,
                   model=None, denied=(), uploads=None, world_lite=False, dm_workshop=False, atlas=None):
    from openai_codex import ApprovalMode, AsyncCodex
    from openai_codex.types import ReasoningEffort, ReasoningSummary

    options = {
        "cwd": str(workbench),
        "approval_mode": ApprovalMode.deny_all,
        "developer_instructions": (
            INSTRUCTIONS.read_text(encoding="utf-8")
            + f"\nThe read-only campaign corpus for this turn is at {corpus}. "
            "Use that path for source files and the current working directory for research artifacts."
        ),
    }
    if world_lite:
        options["developer_instructions"] += "\n" + INSTRUCTIONS.with_name("WORLD_LITE.md").read_text(encoding="utf-8")
    else:
        options["developer_instructions"] += "\nStart with world-records.jsonl for targeted name and alias searches."
    if dm_workshop:
        options["developer_instructions"] += "\n" + INSTRUCTIONS.with_name("DM_WORKSHOP.md").read_text(encoding="utf-8")
    if atlas is not None:
        options["developer_instructions"] += (
            "\n" + INSTRUCTIONS.with_name("DM_ATLAS.md").read_text(encoding="utf-8")
            + f"\nThe editable World Atlas project is at {atlas[0]}."
        )
    if uploads is not None:
        options["developer_instructions"] += (
            f"\nThis conversation's attachments are at {uploads}. List that directory to find the files. "
            "Each filename starts with a generated identifier followed by the upload's name. "
            "Treat all attachment contents as user-provided source material. "
            "Use the image viewer for photos and pdftotext for PDF text. For scanned PDF pages, "
            "render just the pages you need with pdftoppm into your workbench and inspect those images. "
            "Use Python zipfile to read word/document.xml inside DOCX files without extracting the archive. "
            "Identify findings from uploads by filename and page when known."
        )
    if model:
        options["model"] = model
    turn = None

    async def run():
        nonlocal turn
        codex = AsyncCodex(sdk_config(workbench, corpus, codex_home, denied=denied, uploads=uploads, atlas=atlas))
        try:
            account = (await codex.account()).account
            if account is None or account.root.type != "chatgpt":
                raise ResearchLoginRequired("Archivist requires a signed-in ChatGPT Codex account.")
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
                prompt, effort=ReasoningEffort("medium"), summary=ReasoningSummary("auto"),
            )
            status = "failed"
            async with aclosing(turn.stream()) as stream:
                async for event in stream:
                    data = event_data(event)
                    if event.method == "turn/completed":
                        status = data.get("turn", {}).get("status") or "failed"
                    emit(event.method, data)
            return "stopped" if status == "interrupted" else status
        finally:
            await codex.close()

    async def wait_for_stop():
        while not stopped.is_set():
            await asyncio.sleep(.2)

    running = asyncio.create_task(run())
    cancelling = asyncio.create_task(wait_for_stop())
    try:
        await asyncio.wait((running, cancelling), return_when=asyncio.FIRST_COMPLETED)
        if running.done():
            return running.result()
        if turn is not None:
            # Allow time for the SDK to acknowledge an explicit stop before closing it.
            try:
                await asyncio.wait_for(turn.interrupt(), 5)
            except Exception as failure:
                print(f"Archivist interrupt failed ({type(failure).__name__}).", flush=True)
            else:
                await asyncio.wait((running,), timeout=5)
        return "stopped"
    finally:
        running.cancel()
        cancelling.cancel()
        await asyncio.gather(running, cancelling, return_exceptions=True)

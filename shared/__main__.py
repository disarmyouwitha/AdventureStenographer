"""Package a Stenographer run or preview a transcript import."""

import argparse
import json
from pathlib import Path

from .session_package import PackageError, read_package, write_package


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    export = commands.add_parser("export", help="Package a completed Stenographer run.")
    export.add_argument("run_folder", type=Path)
    preview = commands.add_parser("preview", help="Validate a package against a target session.")
    for command in (export, preview):
        command.add_argument("package", type=Path)
        command.add_argument("--campaign-id", required=True)
        command.add_argument("--session-id", required=True)
    args = parser.parse_args()
    scope = {"campaign_id": args.campaign_id, "session_id": args.session_id}
    try:
        if args.command == "export":
            run = json.loads((args.run_folder / "run.json").read_text(encoding="utf-8"))
            transcript = json.loads((args.run_folder / "transcript.json").read_text(encoding="utf-8"))
            write_package(args.package, **scope, run=run, transcript=transcript)
            print(args.package)
        else:
            manifest, transcript = read_package(args.package, **scope)
            print(json.dumps({
                "package_id": manifest["package_id"],
                "version": manifest["version"],
                "campaign_id": manifest["campaign_id"],
                "session_id": manifest["session_id"],
                "run_id": manifest["run_id"],
                "source_sha256": manifest["source_sha256"],
                "segment_count": len(transcript["segments"]),
            }, indent=2))
    except (PackageError, OSError, ValueError, KeyError, TypeError) as error:
        parser.exit(1, f"Package error ({type(error).__name__}).\n" if not isinstance(error, PackageError) else f"{error}\n")


if __name__ == "__main__":
    main()

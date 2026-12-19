"""Build only the DM Atlas checkout and atomically switch its public entry."""

import fcntl
import filecmp
import gzip
import json
import os
from pathlib import Path
import re
import select
import shutil
import stat
import subprocess
import sys
from tempfile import TemporaryDirectory
from time import monotonic
from uuid import uuid4


STATE = Path("/var/lib/stenographer-atlas")
INSTALL = Path("/opt/stenographer-atlas")
DOCUMENT = Path("/var/www/ranna/world-atlas")
URL = "https://ranna.ink/world-atlas/"
VERSION = re.compile(r"atlas-(?:[a-f0-9]{16}|terrain-cache)")
MAX_TREE_BYTES = 120 * 1024 * 1024
DIRECTORY = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW


class PublishError(RuntimeError):
    pass


def copy_tree(source, destination, names=None):
    """Snapshot regular files through directory descriptors, with a shared size budget."""
    remaining = MAX_TREE_BYTES

    def copy(directory, target, entries):
        nonlocal remaining
        for name in entries:
            info = os.stat(name, dir_fd=directory, follow_symlinks=False)
            output = target / name
            if stat.S_ISDIR(info.st_mode):
                child = os.open(name, DIRECTORY, dir_fd=directory)
                try:
                    output.mkdir()
                    copy(child, output, os.listdir(child))
                finally:
                    os.close(child)
            elif stat.S_ISREG(info.st_mode):
                fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
                with os.fdopen(fd, "rb") as stream:
                    current = os.fstat(stream.fileno())
                    if not stat.S_ISREG(current.st_mode) or current.st_nlink != 1:
                        raise PublishError("Atlas sources and assets must be regular, unlinked files.")
                    with output.open("xb") as file:
                        while data := stream.read(65_536):
                            remaining -= len(data)
                            if remaining < 0:
                                raise PublishError("The Atlas source or build exceeds its storage limit.")
                            file.write(data)
            else:
                raise PublishError("Atlas sources and assets must use regular files and directories.")

    fd = os.open(source, DIRECTORY)
    try:
        destination.mkdir()
        copy(fd, destination, names if names is not None else os.listdir(fd))
    finally:
        os.close(fd)


def same_asset(source, destination):
    if destination.is_symlink() or not destination.is_file():
        return False
    if filecmp.cmp(source, destination, shallow=False):
        return True
    if source.suffix != ".gz":
        return False
    # Identical terrain has the same URL even across zlib versions.
    with gzip.open(source, "rb") as left, gzip.open(destination, "rb") as right:
        while data := left.read(65_536):
            if data != right.read(65_536):
                return False
        return not right.read(1)


def install_file(source, destination):
    destination.parent.mkdir(parents=True, exist_ok=True)
    pending = destination.with_name(".atlas-" + uuid4().hex)
    try:
        shutil.copyfile(source, pending)
        pending.chmod(0o644)
        pending.replace(destination)
    finally:
        pending.unlink(missing_ok=True)


def check_connected():
    # The MCP relay closes its only socket if the turn stops.
    if select.select([sys.stdin], [], [], 0)[0] and not sys.stdin.buffer.read(1):
        raise PublishError("The Atlas publish request was cancelled.")


def build(job, working):
    runtime = INSTALL / "node"
    engine = INSTALL / "engine"
    log = job / "build.log"
    command = [
        "/usr/bin/bwrap", "--unshare-all", "--die-with-parent", "--new-session",
        "--ro-bind", "/usr", "/usr", "--ro-bind", "/bin", "/bin", "--ro-bind", "/lib", "/lib",
        "--ro-bind", "/lib64", "/lib64", "--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp",
        "--ro-bind", str(runtime), "/node", "--bind", str(working), "/work",
    ]
    for name in ("node_modules", "scripts", "tests", "package.json", "package-lock.json", "tsconfig.json"):
        command.extend(("--ro-bind", str(engine / name), f"/work/{name}"))
    command.extend([
        "--chdir", "/work", "--setenv", "PATH", "/node/bin:/usr/bin:/bin",
        "--setenv", "HOME", "/tmp", "--setenv", "NODE_OPTIONS", "--max-old-space-size=480",
        "/node/bin/npm", "test",
    ])
    with log.open("wb") as output, subprocess.Popen(
        command, stdin=subprocess.DEVNULL, stdout=output, stderr=subprocess.STDOUT, env={},
    ) as process:
        try:
            deadline = monotonic() + 540
            while process.poll() is None:
                check_connected()
                if monotonic() >= deadline or log.stat().st_size > 4 * 1024 * 1024:
                    raise PublishError("The Atlas build exceeded its time or output limit.")
                try:
                    process.wait(timeout=1)
                except subprocess.TimeoutExpired:
                    pass
        finally:
            if process.poll() is None:
                process.kill()
        if process.returncode:
            with log.open("rb") as diagnostic:
                diagnostic.seek(max(0, log.stat().st_size - 6000))
                message = diagnostic.read().decode("utf-8", errors="replace").strip()
            raise PublishError("Atlas build or tests failed. " + message)


def install_release(dist, document, before_switch):
    entry = dist / "index.html"
    revision = re.search(r'src="(atlas-[0-9a-f]{16})/app\.js"', entry.read_text(encoding="utf-8"))
    if not revision or not (dist / revision[1] / "app.js").is_file():
        raise PublishError("The build did not produce a versioned Atlas viewer.")
    immutable = [path for path in dist.iterdir() if VERSION.fullmatch(path.name)]
    for release in immutable:
        for source in release.rglob("*"):
            if not source.is_file():
                continue
            target = document / source.relative_to(dist)
            if (target.exists() or target.is_symlink()) and not same_asset(source, target):
                raise PublishError("Existing immutable Atlas asset differs: " + source.name)
    for release in immutable:
        for source in release.rglob("*"):
            if source.is_file():
                target = document / source.relative_to(dist)
                if not target.exists():
                    install_file(source, target)
    # Once we start switching the shared assets, complete the entry switch as
    # one publication even if the client disconnects.
    before_switch()
    for directory in ("maps", "vendor"):
        for source in (dist / directory).rglob("*"):
            if source.is_file():
                target = document / source.relative_to(dist)
                if not same_asset(source, target):
                    install_file(source, target)
    reference = dist / "reference.webp"
    if reference.is_file() and not same_asset(reference, document / reference.name):
        install_file(reference, document / reference.name)
    install_file(entry, document / entry.name)
    return revision[1]


def run():
    if sys.stdin.buffer.readline(32) != b"publish\n":
        raise PublishError("Unknown Atlas publisher request.")
    with (STATE / "builds" / "build.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as error:
            raise PublishError("Another Atlas release is already building.") from error
        with TemporaryDirectory(dir=STATE / "builds") as directory:
            job = Path(directory)
            working = job / "work"
            copy_tree(STATE / "source", working, ("index.html", "public", "src"))
            for name in ("package.json", "package-lock.json", "tsconfig.json"):
                (working / name).touch()
            for name in ("node_modules", "scripts", "tests"):
                (working / name).mkdir()
            build(job, working)
            release = job / "release"
            copy_tree(working / "dist", release)
            revision = install_release(release, DOCUMENT, check_connected)
    return f"Published {revision}. Build and tests passed. Refresh {URL}"


if __name__ == "__main__":
    try:
        result = {"ok": True, "message": run()}
    except (OSError, ValueError, PublishError) as error:
        result = {"ok": False, "message": str(error)}
    print(json.dumps(result), flush=True)

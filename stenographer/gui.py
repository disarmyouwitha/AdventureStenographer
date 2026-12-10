"""Stenographer desktop app for Ubuntu's GTK 3 desktop."""

import argparse
import json
import os
from pathlib import Path
import signal
import subprocess
from threading import Thread
from time import monotonic
from urllib.parse import urlsplit

import gi

gi.require_version("Gtk", "3.0")
gi.require_version("Gdk", "3.0")
from gi.repository import Gdk, Gio, GLib, Gtk

if __package__:
    from .wisp import DEFAULT_OUTPUT, EVENT_PREFIX
else:
    from wisp import DEFAULT_OUTPUT, EVENT_PREFIX


class StenographerWindow(Gtk.Window):
    def __init__(self, python, output):
        super().__init__(title="Stenographer")
        self.python = python
        self.output = output
        self.process = None
        self.run_path = None
        self.last_file = None
        self.started = 0.0
        self.cancelled = False
        self.warning = ""

        self.set_default_size(620, 355)
        content = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=14, margin=20)
        self.add(content)

        settings = Gtk.Box(spacing=12)
        self.profile = Gtk.ComboBoxText()
        self.profile.append("gpu", "GPU · Large v3")
        self.profile.append("cpu", "CPU · Small")
        self.profile.set_active_id("gpu")
        settings.pack_start(self.profile, False, False, 0)
        self.speakers = Gtk.CheckButton(label="Detect speakers")
        self.speakers.set_active(True)
        settings.pack_start(self.speakers, False, False, 0)
        count_label = Gtk.Label.new_with_mnemonic("_Speaker count")
        self.speaker_count = Gtk.Entry(placeholder_text="Auto", width_chars=5)
        self.speaker_count.set_input_purpose(Gtk.InputPurpose.DIGITS)
        self.speaker_count.set_tooltip_text("Enter the number of people speaking, including the DM. Leave blank for auto-detection.")
        count_label.set_mnemonic_widget(self.speaker_count)
        settings.pack_start(count_label, False, False, 0)
        settings.pack_start(self.speaker_count, False, False, 0)
        self.speakers.connect("toggled", lambda _button: self.update_controls())
        content.pack_start(settings, False, False, 0)

        self.drop_area = Gtk.EventBox(visible_window=True)
        panel = Gtk.Frame()
        self.drop_area.add(panel)
        prompt = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=12, margin=24)
        panel.add(prompt)
        heading = Gtk.Label()
        heading.set_markup("<big><b>Drop an audio file here</b></big>")
        prompt.pack_start(heading, True, False, 0)
        self.choose = Gtk.Button(label="Choose Audio…", halign=Gtk.Align.CENTER)
        self.choose.connect("clicked", self.choose_audio)
        prompt.pack_start(self.choose, False, False, 0)
        self.drop_area.drag_dest_set(
            Gtk.DestDefaults.MOTION | Gtk.DestDefaults.HIGHLIGHT,
            [Gtk.TargetEntry.new("text/uri-list", 0, 0)], Gdk.DragAction.COPY,
        )
        self.drop_area.connect("drag-drop", self.request_drop)
        self.drop_area.connect("drag-data-received", self.drop_audio)
        content.pack_start(self.drop_area, True, True, 0)

        self.filename = Gtk.Label(xalign=0, selectable=True)
        self.filename.set_line_wrap(True)
        content.pack_start(self.filename, False, False, 0)
        self.status = Gtk.Label(label="Ready", xalign=0, selectable=True)
        self.status.set_line_wrap(True)
        self.status.set_max_width_chars(70)
        content.pack_start(self.status, False, False, 0)
        self.progress = Gtk.ProgressBar()
        content.pack_start(self.progress, False, False, 0)

        actions = Gtk.Box(spacing=8)
        self.elapsed = Gtk.Label(xalign=0)
        actions.pack_start(self.elapsed, True, True, 0)
        self.retry = Gtk.Button(label="Retry")
        self.retry.connect("clicked", lambda _button: self.start(self.last_file))
        actions.pack_start(self.retry, False, False, 0)
        self.cancel = Gtk.Button(label="Cancel")
        self.cancel.connect("clicked", self.cancel_run)
        actions.pack_start(self.cancel, False, False, 0)
        self.open_output = Gtk.Button(label="Open Output Folder")
        self.open_output.connect("clicked", self.open_folder)
        actions.pack_start(self.open_output, False, False, 0)
        content.pack_start(actions, False, False, 0)
        self.update_controls()
        self.connect("delete-event", self.close_window)
        GLib.timeout_add(150, self.update_progress)

    def update_controls(self):
        idle = self.process is None
        for widget in (self.choose, self.profile, self.speakers):
            widget.set_sensitive(idle)
        self.speaker_count.set_sensitive(idle and self.speakers.get_active())
        self.cancel.set_sensitive(not idle and not self.cancelled)
        self.retry.set_sensitive(idle and self.last_file is not None)
        self.open_output.set_sensitive(idle and self.run_path is not None)

    def choose_audio(self, _button):
        dialog = Gtk.FileChooserNative.new(
            "Choose a recording", self, Gtk.FileChooserAction.OPEN, "Transcribe", "Cancel"
        )
        if dialog.run() == Gtk.ResponseType.ACCEPT:
            self.start(Path(dialog.get_filename()))
        dialog.destroy()

    def request_drop(self, widget, context, _x, _y, time):
        target = widget.drag_dest_find_target(context, None)
        if not target or self.process is not None:
            return False
        widget.drag_get_data(context, target, time)
        return True

    def drop_audio(self, _widget, context, _x, _y, selection, _info, time):
        uris = selection.get_uris() or []
        uri = urlsplit(uris[0]) if len(uris) == 1 else None
        path = Gio.File.new_for_uri(uris[0]).get_path() if uri and uri.scheme == "file" and not uri.netloc else None
        accepted = bool(path and self.start(Path(path)))
        if not path and self.process is None:
            self.status.set_text("Drop one local audio file.")
        Gtk.drag_finish(context, accepted, False, time)

    def start(self, path):
        if self.process is not None:
            return False
        if not path.is_file():
            self.status.set_text("Choose a readable local audio file.")
            return False
        detect_speakers = self.speakers.get_active()
        count_text = self.speaker_count.get_text().strip() if detect_speakers else ""
        count = None
        if count_text:
            try:
                count = int(count_text)
                if count < 1:
                    raise ValueError
            except ValueError:
                self.status.set_text("Enter a positive whole number for speaker count, or leave it blank for Auto.")
                self.speaker_count.grab_focus()
                return False
        self.last_file = path
        self.run_path = None
        self.warning = ""
        self.cancelled = False
        self.filename.set_text(path.name)
        self.status.set_text("Starting transcription…")
        self.progress.set_fraction(0)
        self.started = monotonic()
        command = [
            self.python, str(Path(__file__).with_name("wisp.py")), str(path.resolve()),
            "--output", str(self.output), "--profile", self.profile.get_active_id(), "--json-events",
        ]
        if not detect_speakers:
            command.append("--no-diarize")
        elif count is not None:
            command.extend(["--min-speakers", str(count), "--max-speakers", str(count)])
        try:
            self.process = subprocess.Popen(
                command, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True,
                errors="replace", start_new_session=True,
            )
        except OSError as error:
            self.status.set_text(f"Could not start the transcription environment. {error}")
            self.update_controls()
            return False
        self.update_controls()
        Thread(target=self.read_worker, args=(self.process,), daemon=True).start()
        return True

    def read_worker(self, process):
        outcome = {}
        with process.stdout:
            for line in process.stdout:
                if not line.startswith(EVENT_PREFIX):
                    continue
                try:
                    event = json.loads(line[len(EVENT_PREFIX):])
                except json.JSONDecodeError:
                    continue
                if event["event"] in {"complete", "error"}:
                    outcome = event
                GLib.idle_add(self.show_event, event)
        GLib.idle_add(self.finish, process.wait(), outcome)

    def show_event(self, event):
        kind = event["event"]
        if kind == "run":
            self.run_path = Path(event["path"])
        if self.cancelled:
            return
        if kind == "stage":
            self.status.set_text(event["message"])
        elif kind == "warning":
            self.warning = event["message"]

    def finish(self, returncode, outcome):
        self.update_progress()
        self.process = None
        self.progress.set_fraction(0)
        if self.cancelled and outcome.get("event") != "complete":
            self.status.set_text("Cancelled. Any intermediate files are in the run folder.")
        elif returncode or outcome.get("event") != "complete":
            self.status.set_text(outcome.get("message", f"Transcription stopped (exit {returncode}). See the CLI for diagnostics."))
        else:
            speaker_status = outcome["diarization"]
            detail = {
                "labeled": "Speaker labels included.",
                "disabled": "Speaker detection was off.",
                "no_speech": "No speech detected.",
                "no_labels": "No speakers could be assigned.",
            }.get(speaker_status, self.warning)
            self.status.set_text(f"Transcript ready. {detail}")
            self.progress.set_fraction(1)
        self.update_controls()

    def update_progress(self):
        if self.process is not None:
            seconds = int(monotonic() - self.started)
            minutes, seconds = divmod(seconds, 60)
            self.elapsed.set_text(f"{minutes}:{seconds:02d} elapsed")
            self.progress.pulse()
        return GLib.SOURCE_CONTINUE

    def cancel_run(self, _button):
        if self.process is None:
            return
        self.cancelled = True
        self.status.set_text("Cancelling…")
        self.update_controls()
        try:
            os.killpg(self.process.pid, signal.SIGTERM)
        except ProcessLookupError:
            pass

    def open_folder(self, _button):
        try:
            Gio.AppInfo.launch_default_for_uri(self.run_path.as_uri(), None)
        except GLib.Error as error:
            self.status.set_text(f"Output folder {self.run_path}\n{error.message}")

    def close_window(self, _widget, _event):
        if self.process is not None:
            self.status.set_text("Cancel the current transcription before closing.")
            return True
        Gtk.main_quit()
        return False


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    local_python = Path(__file__).resolve().parent.parent / ".venv/bin/python"
    parser.add_argument("--python", default=str(local_python), help="Python executable with WhisperX installed.")
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    args = parser.parse_args(argv)
    window = StenographerWindow(args.python, args.output.expanduser().resolve())
    window.show_all()
    Gtk.main()


if __name__ == "__main__":
    main()

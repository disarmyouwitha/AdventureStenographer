# Stenographer

Stenographer runs locally on Ubuntu. Open the desktop app, then drop one
recording onto the window or choose it with **Choose Audio**. Processing begins
immediately. The window shows the current stage and elapsed time. When it
finishes, **Open Output Folder** shows the transcript files.

## Launch on Wintermute

From the repository root, after setup:

```sh
/usr/bin/python3 -m stenographer.gui
```

For a fresh setup on Ubuntu x86-64, install FFmpeg, `python3-gi`, and
`gir1.2-gtk-3.0`, then use Python 3.10 with venv support:

```sh
python3.10 -m venv .venv
.venv/bin/python -m pip install -r stenographer/requirements-linux.txt
```

The GUI uses Ubuntu's system Python for GTK. The transcription process uses
the pinned Python environment with WhisperX 3.7.4, PyTorch 2.8.0, and
pyannote.audio 3.4.0. The default GPU profile uses CUDA, large-v3, and FP16;
the CPU profile uses small and INT8. The first run may fetch the selected
models. The recordings are decoded and processed locally.

On Wintermute, a 14-second synthetic two-speaker recording took about four
seconds through GPU transcription, alignment, and diarization after imports,
using cached models. CPU transcription and alignment took about ten seconds.
Full-length session performance is unmeasured.

Set **Speaker count** before dropping a file if you know how many people speak
in the recording, including the DM. Leave it blank for automatic detection.
For the same behavior on the command line, set `--min-speakers` and
`--max-speakers` to the same number. **Detect speakers** uses the existing
Hugging Face login or `HF_TOKEN`.
The account needs access to `pyannote/speaker-diarization-3.1` and
`pyannote/segmentation-3.0`. If speaker detection is off or unavailable,
Stenographer exports the transcript with unknown speakers and shows that
status in the window.

## Files and command line

Each run gets a new folder under `stenographer/out/` by default. It holds
the raw ASR and alignment JSON, the speaker-assigned transcript JSON,
speaker-grouped Markdown, TXT, SRT, VTT, and `run.json` with the source
checksum, settings, timings, and speaker status. When word alignment is
incomplete, Markdown uses the segment timestamp. The JSON preserves the
original word evidence and any missing timing. Use `--output` to put runs
elsewhere. The default output folder and `stenographer/audio/` recordings
are ignored by Git.

```sh
.venv/bin/python -m stenographer.wisp "/path/to/recording.wav" --language en --min-speakers 4 --max-speakers 7
python3 -m stenographer.post "/path/to/transcript.json" --speaker-map "/path/to/names.json"
```

The speaker map is optional and applies only to the Markdown it generates.
`stenographer.debug_whisperx` takes the same arguments as the CLI and runs the
same stages. Check `--help` for profiles and options.

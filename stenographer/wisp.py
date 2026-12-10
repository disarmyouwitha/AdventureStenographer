"""Transcribe a local recording and write the artifacts for a single run."""

import argparse
from collections import defaultdict
from copy import deepcopy
from ctypes import CDLL, RTLD_GLOBAL
from datetime import datetime, timezone
import hashlib
from importlib.util import find_spec
import json
import os
from pathlib import Path
import re
import subprocess
from tempfile import mkdtemp
from time import monotonic

if __package__:
    from .post import collapse_by_speaker, write_markdown
else:
    from post import collapse_by_speaker, write_markdown


DEFAULT_OUTPUT = Path(__file__).resolve().parent / "out"
PROFILES = {
    "gpu": ("large-v3", "cuda", "float16", 8),
    "cpu": ("small", "cpu", "int8", 4),
}
EVENT_PREFIX = "STENOGRAPHER "


def public_error(error):
    return re.sub(r"hf_[A-Za-z0-9_-]+", "[redacted]", str(error)).strip()


def write_json(path, data):
    with path.open("x", encoding="utf-8") as output:
        json.dump(data, output, ensure_ascii=False, indent=2)
        output.write("\n")


def load_cuda_libraries():
    # CTranslate2 loads cuDNN by SONAME. Torch's pip wheels can be installed
    # without their libraries being on the system dynamic loader's path.
    spec = find_spec("nvidia.cudnn")
    libraries = Path(next(iter(spec.submodule_search_locations))) / "lib"
    try:
        for name in ("cudnn", "cudnn_cnn", "cudnn_ops", "cudnn_graph"):
            CDLL(str(libraries / f"lib{name}.so.9"), mode=RTLD_GLOBAL)
    except OSError as error:
        raise RuntimeError("Could not load cuDNN 9. Install the pinned GPU dependencies or select CPU.") from error


def transcribe_with_whisperx(
    audio_path: str,
    out_dir=DEFAULT_OUTPUT,
    language: str | None = None,
    model_name: str = "large-v3",
    device: str = "cuda",
    compute_type: str = "float16",
    batch_size: int = 8,
    min_speakers: int | None = None,
    max_speakers: int | None = None,
    hf_token_env: str = "HF_TOKEN",
    *,
    diarize: bool = True,
    report=lambda _event, **_fields: None,
):
    source = Path(audio_path).expanduser().resolve()
    if not source.is_file():
        raise ValueError("Choose an existing local audio file.")
    hints = [count for count in (min_speakers, max_speakers) if count is not None]
    if any(count < 1 for count in hints) or hints != sorted(hints):
        raise ValueError("Speaker counts must be positive, with minimum at most maximum.")
    if batch_size < 1:
        raise ValueError("Batch size must be positive.")

    report("stage", message="Loading transcription engine")
    import numpy as np
    import torch
    import whisperx
    from huggingface_hub import get_token
    from omegaconf.base import ContainerMetadata, Metadata
    from omegaconf.listconfig import ListConfig
    from omegaconf.nodes import AnyNode
    from pyannote.audio.core.model import Introspection
    from pyannote.audio.core.task import Problem, Resolution, Specifications
    from torch.torch_version import TorchVersion
    from typing import Any
    from whisperx.audio import SAMPLE_RATE
    from whisperx.diarize import DiarizationPipeline
    from whisperx.utils import get_writer

    if device == "cuda":
        if not torch.cuda.is_available():
            raise RuntimeError("CUDA is unavailable. Check the NVIDIA driver or select CPU.")
        load_cuda_libraries()

    report("stage", message="Reading audio")
    started = monotonic()
    with source.open("rb") as recording:
        size = os.fstat(recording.fileno()).st_size
        hasher = hashlib.sha256()
        for block in iter(lambda: recording.read(1024 * 1024), b""):
            hasher.update(block)
        digest = hasher.hexdigest()
    decoded = subprocess.run(
        [
            "ffmpeg", "-nostdin", "-v", "error", "-protocol_whitelist", "file,pipe",
            "-i", str(source), "-map", "0:a:0", "-ac", "1", "-ar", str(SAMPLE_RATE),
            "-f", "s16le", "pipe:1",
        ],
        stdout=subprocess.PIPE, stderr=subprocess.PIPE,
    )
    if decoded.returncode or not decoded.stdout:
        raise ValueError("FFmpeg could not read an audio stream from this file.")
    audio = np.frombuffer(decoded.stdout, dtype=np.int16).astype(np.float32) / 32768.0
    del decoded

    output_root = Path(out_dir).expanduser().resolve()
    output_root.mkdir(parents=True, exist_ok=True)
    safe_stem = re.sub(r"[^\w.-]", "_", source.stem).strip(".")[:50] or "recording"
    run_dir = Path(mkdtemp(prefix=f"{safe_stem}-", dir=output_root))
    report("run", path=str(run_dir))
    stage_started = monotonic()
    stage_times = {"read_seconds": round(stage_started - started, 2)}

    # WhisperX 3.7.4's bundled VAD and pyannote 3.x checkpoints contain these
    # metadata types. Keep torch's weights-only loader enabled for other globals.
    vad_globals = [
        Any, list, int, dict, defaultdict, Metadata, ContainerMetadata, ListConfig, AnyNode,
        TorchVersion, Introspection, Specifications, Resolution, Problem,
    ]

    report("stage", message=f"Transcribing with {model_name}")
    with torch.serialization.safe_globals(vad_globals):
        asr = whisperx.load_model(model_name, device=device, compute_type=compute_type, language=language)
    result = asr.transcribe(audio, batch_size=batch_size, language=language)
    del asr
    write_json(run_dir / "asr.json", result)
    stage_times["transcription_seconds"] = round(monotonic() - stage_started, 2)

    report("stage", message="Aligning words to audio")
    stage_started = monotonic()
    detected_language = result["language"]
    if result["segments"]:
        align_model, metadata = whisperx.load_align_model(language_code=detected_language, device=device)
        aligned = whisperx.align(result["segments"], align_model, metadata, audio, device=device)
        del align_model
    else:
        aligned = {"segments": [], "word_segments": []}
    aligned["language"] = detected_language
    write_json(run_dir / "aligned.json", aligned)
    stage_times["alignment_seconds"] = round(monotonic() - stage_started, 2)

    token = (os.getenv(hf_token_env) or get_token()) if diarize else None
    speaker_status = "disabled"
    transcript = aligned
    if diarize and not token:
        speaker_status = "skipped_no_token"
        report("warning", message="Speaker labels skipped. Sign in to Hugging Face or set HF_TOKEN.")
    elif diarize and aligned["segments"]:
        report("stage", message="Detecting speakers")
        stage_started = monotonic()
        try:
            with torch.serialization.safe_globals([TorchVersion, Specifications, Resolution, Problem]):
                diar_model = DiarizationPipeline(use_auth_token=token, device=device)
                turns = diar_model(audio, min_speakers=min_speakers, max_speakers=max_speakers)
            # WhisperX assigns labels in place. Keep the aligned evidence intact
            # if assignment fails partway through.
            transcript = whisperx.assign_word_speakers(turns, deepcopy(aligned))
            speaker_status = "labeled" if any(s.get("speaker") for s in transcript["segments"]) else "no_labels"
        except Exception as error:
            speaker_status = "failed"
            message = public_error(error).replace(token, "[redacted]")
            report("warning", message=f"Speaker labeling unavailable ({type(error).__name__}). {message}".strip())
        stage_times["diarization_seconds"] = round(monotonic() - stage_started, 2)
    elif diarize:
        speaker_status = "no_speech"

    report("stage", message="Writing transcript files")
    stage_started = monotonic()
    paths = {ext: str(run_dir / f"transcript.{ext}") for ext in ("json", "txt", "srt", "vtt", "md")}
    write_json(Path(paths["json"]), transcript)
    # WhisperX's subtitle writer assumes every segment has a word list if the
    # first one does. Use its segment-based presentation for mixed alignment.
    captions = {
        **transcript,
        "segments": [{key: value for key, value in segment.items() if key != "words"}
                     for segment in transcript["segments"]],
    }
    options = {"max_line_width": None, "max_line_count": None, "highlight_words": False}
    for ext in ("txt", "srt", "vtt"):
        get_writer(ext, str(run_dir))(captions, "transcript.wav", options)
    write_markdown(collapse_by_speaker(transcript), paths["md"])
    stage_times["export_seconds"] = round(monotonic() - stage_started, 2)
    write_json(run_dir / "run.json", {
        "run_id": run_dir.name,
        "completed_at": datetime.now(timezone.utc).isoformat(),
        "source": {"filename": source.name, "bytes": size, "sha256": digest, "duration_seconds": len(audio) / SAMPLE_RATE},
        "model": model_name,
        "device": device,
        "compute_type": compute_type,
        "batch_size": batch_size,
        "language": detected_language,
        "diarization": speaker_status,
        "min_speakers": min_speakers,
        "max_speakers": max_speakers,
        "stage_times": stage_times,
    })
    report("complete", path=str(run_dir), diarization=speaker_status)
    return transcript, paths


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("audio", help="Path to a local audio file.")
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--profile", choices=PROFILES, default="gpu")
    parser.add_argument("--model")
    parser.add_argument("--language", help="Language code. Defaults to auto-detection.")
    parser.add_argument("--batch-size", type=int)
    parser.add_argument("--min-speakers", type=int)
    parser.add_argument("--max-speakers", type=int)
    parser.add_argument("--no-diarize", action="store_true")
    parser.add_argument("--json-events", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args(argv)
    model, device, compute, batch = PROFILES[args.profile]
    stage = "Starting transcription"

    def report(event, **fields):
        nonlocal stage
        if event == "stage":
            stage = fields["message"]
        if args.json_events:
            print(EVENT_PREFIX + json.dumps({"event": event, **fields}), flush=True)
        elif "message" in fields:
            print(fields["message"], flush=True)
        elif "path" in fields:
            print(f"{'Finished' if event == 'complete' else 'Run folder'}: {fields['path']}", flush=True)

    try:
        transcribe_with_whisperx(
            args.audio, args.output, language=args.language, model_name=args.model or model,
            device=device, compute_type=compute, batch_size=batch if args.batch_size is None else args.batch_size,
            min_speakers=args.min_speakers, max_speakers=args.max_speakers,
            diarize=not args.no_diarize, report=report,
        )
    except Exception as error:
        report("error", message=f"{stage} failed. {public_error(error) or type(error).__name__}")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

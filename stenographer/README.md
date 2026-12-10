# Stenographer

The original local files were `wisp.py` (WhisperX transcription, alignment, and
diarization), `post.py` (speaker-grouped Markdown), and `debug_whisperx.py`
(step-by-step diagnostics). The first two retain their original header names,
`run_whisperx.py` and `to_markdown.py`. The recovery removed a credential from
a comment and replaced campaign-specific input filenames and speaker examples.

The old virtual environment recorded Python 3.10.19 and contained WhisperX
3.7.4, PyTorch and torchaudio 2.8.0, Transformers 4.57.1, pyannote.audio 3.4.0,
faster-whisper 1.2.1, and CTranslate2 4.6.1. The transcription scripts assume
CUDA and FFmpeg, and read `HF_TOKEN` from the environment for diarization.

WhisperX 3.7.4 lacks the top-level `DiarizationPipeline` and the
`whisperx.utils.write_*` functions used by these scripts. The original API calls
are preserved for inspection. `post.py` uses the Python standard library and
reads `out/transcript.json` relative to the working directory.

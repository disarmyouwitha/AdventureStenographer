# file: run_whisperx.py
import os, json
import whisperx

def transcribe_with_whisperx(
    audio_path: str,
    out_dir: str = "out",
    language: str | None = None,        # None = auto
    model_name: str = "large-v3",
    device: str = "cuda",
    compute_type: str = "float16",
    batch_size: int = 24,
    min_speakers: int | None = None,
    max_speakers: int | None = None,
    hf_token_env: str = "HF_TOKEN",
):
    os.makedirs(out_dir, exist_ok=True)
    hf_token = os.getenv(hf_token_env, None)
    if hf_token is None:
        raise RuntimeError("HF_TOKEN not set (export your Hugging Face read token).")

    # 1) ASR
    asr = whisperx.load_model(model_name, device=device, compute_type=compute_type)
    result = asr.transcribe(audio_path, batch_size=batch_size, language=language)

    # 2) Word alignment (forced alignment = accurate word timestamps)
    align_model, metadata = whisperx.load_align_model(
        language_code=result["language"], device=device
    )
    result_aligned = whisperx.align(
        result["segments"], align_model, metadata, audio_path, device=device
    )

    # 3) Diarization (pyannote)
    diar = whisperx.DiarizationPipeline(use_auth_token=hf_token, device=device)
    diar_kwargs = {}
    if min_speakers is not None: diar_kwargs["min_speakers"] = min_speakers
    if max_speakers is not None: diar_kwargs["max_speakers"] = max_speakers
    diar_segments = diar(audio_path, **diar_kwargs)

    # 4) Fuse speakers onto words/segments
    result_diarized = whisperx.assign_word_speakers(diar_segments, result_aligned)

    # 5) Write artifacts
    json_path = os.path.join(out_dir, "transcript.json")
    txt_path  = os.path.join(out_dir, "transcript.txt")
    srt_path  = os.path.join(out_dir, "transcript.srt")
    vtt_path  = os.path.join(out_dir, "transcript.vtt")

    with open(json_path, "w", encoding="utf-8") as f:
        json.dump(result_diarized, f, ensure_ascii=False, indent=2)

    whisperx.utils.write_txt(result_diarized, txt_path)
    whisperx.utils.write_srt(result_diarized, srt_path)
    whisperx.utils.write_vtt(result_diarized, vtt_path)

    return result_diarized, {"json": json_path, "txt": txt_path, "srt": srt_path, "vtt": vtt_path}

if __name__ == "__main__":
    # Example: 5–7 speakers at a D&D table
    result, paths = transcribe_with_whisperx(
        audio_path="audio/example.wav",
        out_dir="out",
        language="en",
        min_speakers=5,
        max_speakers=7,
    )
    print("Wrote:", paths)

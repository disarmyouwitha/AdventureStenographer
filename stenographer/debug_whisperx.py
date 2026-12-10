import os
import json

print("=== IMPORTS ===")
try:
    import torch
    import transformers
    import whisperx
    print("torch:", torch.__version__)
    print("transformers:", transformers.__version__)
    #print("whisperx:", whisperx.__version__)
except Exception as e:
    print("❌ Import error:", repr(e))
    raise

AUDIO = "audio/example.wav"  # adjust path if needed
DEVICE = "cuda"
MODEL_NAME = "large-v3"
COMPUTE_TYPE = "float16"

print("\n=== STEP 1: load_model ===")
try:
    model = whisperx.load_model(MODEL_NAME, device=DEVICE, compute_type=COMPUTE_TYPE)
    print("✅ load_model OK")
except Exception as e:
    print("❌ load_model failed:", repr(e))
    raise

print("\n=== STEP 2: transcribe (short test) ===")
try:
    # For debugging, you can point to a short test clip to avoid waiting on 4h.
    result = model.transcribe(AUDIO, batch_size=8, language="en")
    print("✅ transcribe OK, segments:", len(result.get("segments", [])))
except Exception as e:
    print("❌ transcribe failed:", repr(e))
    raise

print("\n=== STEP 3: load_align_model ===")
try:
    align_model, metadata = whisperx.load_align_model(
        language_code=result["language"], device=DEVICE
    )
    print("✅ load_align_model OK")
except Exception as e:
    print("❌ load_align_model failed:", repr(e))
    raise

print("\n=== STEP 4: align ===")
try:
    result_aligned = whisperx.align(
        result["segments"], align_model, metadata, AUDIO, device=DEVICE
    )
    print("✅ align OK, first aligned segment:",
          result_aligned["segments"][0] if result_aligned["segments"] else "none")
except Exception as e:
    print("❌ align failed:", repr(e))
    raise

print("\n=== STEP 5: diarization (pyannote) ===")
HF_TOKEN = os.getenv("HF_TOKEN")
if HF_TOKEN is None:
    print("⚠️ HF_TOKEN not set, skipping diarization test.")
    result_diarized = result_aligned
else:
    try:
        diarize_model = whisperx.DiarizationPipeline(
            use_auth_token=HF_TOKEN, device=DEVICE
        )
        diarize_segments = diarize_model(AUDIO, min_speakers=4, max_speakers=7)
        print("✅ diarization raw segments:", len(diarize_segments["segments"]))
        result_diarized = whisperx.assign_word_speakers(
            diarize_segments, result_aligned
        )
        print("✅ assign_word_speakers OK")
    except Exception as e:
        print("❌ diarization failed:", repr(e))
        raise

print("\n=== STEP 6: write outputs ===")
os.makedirs("out", exist_ok=True)
json_path = "out/transcript.json"
with open(json_path, "w", encoding="utf-8") as f:
    json.dump(result_diarized, f, ensure_ascii=False, indent=2)
whisperx.utils.write_srt(result_diarized, "out/transcript.srt")
whisperx.utils.write_vtt(result_diarized, "out/transcript.vtt")
whisperx.utils.write_txt(result_diarized, "out/transcript.txt")

print("\n✅ All steps completed. Output in ./out/")

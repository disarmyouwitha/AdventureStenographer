# file: to_markdown.py
import json, os
from datetime import timedelta
from typing import Dict, Any, List

def fmt_ts(t: float) -> str:
    # HH:MM:SS.mmm
    td = timedelta(seconds=max(t, 0.0))
    total = int(td.total_seconds())
    ms = int(round((td.total_seconds() - total) * 1000))
    hh = total // 3600
    mm = (total % 3600) // 60
    ss = total % 60
    return f"{hh:02d}:{mm:02d}:{ss:02d}.{ms:03d}"

def collapse_by_speaker(
    data: Dict[str, Any],
    speaker_map: Dict[str, str] | None = None,
    max_gap: float = 1.2,   # split paragraph if pause > 1.2s
    min_chars: int = 1,
) -> List[Dict[str, Any]]:
    """
    Turn WhisperX JSON into blocks: {speaker, start, end, text}
    Combines consecutive words by the same speaker until speaker changes or gap > max_gap.
    """
    words = []
    # Prefer word-level timing; fall back to segment level if needed
    for seg in data.get("segments", []):
        seg_speaker = seg.get("speaker")
        if "words" in seg and seg["words"]:
            for w in seg["words"]:
                spk = w.get("speaker", seg_speaker)
                if spk is None:  # if diarization missing on word, inherit from segment
                    spk = seg_speaker
                if w.get("word") is None: 
                    continue
                words.append({
                    "speaker": spk or "SPK_??",
                    "start": w.get("start", seg.get("start", 0.0)),
                    "end": w.get("end", seg.get("end", 0.0)),
                    "text": w["word"]
                })
        else:
            # coarse segment fallback
            words.append({
                "speaker": seg_speaker or "SPK_??",
                "start": seg.get("start", 0.0),
                "end": seg.get("end", 0.0),
                "text": seg.get("text", "").strip()
            })

    words.sort(key=lambda w: w["start"])
    blocks = []
    cur = None

    def push_cur():
        nonlocal cur
        if cur and len(cur["text"].strip()) >= min_chars:
            blocks.append(cur)
        cur = None

    for w in words:
        spk = w["speaker"] or "SPK_??"
        if speaker_map and spk in speaker_map:
            spk_label = speaker_map[spk]
        else:
            spk_label = spk

        if cur is None:
            cur = {"speaker": spk_label, "start": w["start"], "end": w["end"], "text": w["text"].strip()}
            continue

        gap = w["start"] - cur["end"]
        if spk_label != cur["speaker"] or gap > max_gap:
            push_cur()
            cur = {"speaker": spk_label, "start": w["start"], "end": w["end"], "text": w["text"].strip()}
        else:
            cur["end"] = max(cur["end"], w["end"])
            cur["text"] += (" " if not cur["text"].endswith(("-", "—")) else "") + w["text"].strip()

    push_cur()
    return blocks

def write_markdown(blocks: List[Dict[str, Any]], out_md: str):
    with open(out_md, "w", encoding="utf-8") as f:
        f.write("# D&D Session Notes (Speaker-grouped)\n\n")
        for b in blocks:
            ts = f"{fmt_ts(b['start'])}–{fmt_ts(b['end'])}"
            # Bold speaker; timestamp inline
            f.write(f"**{b['speaker']}**  _[{ts}]_\n")
            f.write(b["text"].strip() + "\n\n")

if __name__ == "__main__":
    data = json.load(open("out/transcript.json", "r", encoding="utf-8"))
    # Map model speakers to real names (edit these)
    speaker_map = {
        # "SPEAKER_00": "Example Speaker",
        # add as needed...
    }
    blocks = collapse_by_speaker(data, speaker_map=speaker_map, max_gap=1.2)
    out_md = "out/session_notes.md"
    write_markdown(blocks, out_md)
    print("Wrote", out_md)

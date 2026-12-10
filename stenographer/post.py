"""Turn an aligned WhisperX transcript into speaker-grouped Markdown."""

import argparse
import json
from pathlib import Path
from typing import Dict, Any, List

def fmt_ts(t: float) -> str:
    # HH:MM:SS.mmm
    total, ms = divmod(round(max(t, 0.0) * 1000), 1000)
    hh, remainder = divmod(total, 3600)
    mm, ss = divmod(remainder, 60)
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
        segment_words = [word for word in (seg.get("words") or []) if word.get("word") is not None]
        fully_aligned = segment_words and all(
            word.get("start") is not None and word.get("end") is not None for word in segment_words
        )
        if fully_aligned:
            for w in segment_words:
                spk = w.get("speaker", seg_speaker)
                if spk is None:  # if diarization missing on word, inherit from segment
                    spk = seg_speaker
                words.append({
                    "speaker": spk or "SPK_??",
                    "start": w["start"],
                    "end": w["end"],
                    "text": w["word"]
                })
        else:
            # Keep unaligned words in their original order without adding word timestamps.
            text = seg.get("text", "").strip() or " ".join(word["word"] for word in segment_words)
            if seg.get("start") is None or seg.get("end") is None:
                raise ValueError("Segment is missing its start or end timestamp.")
            words.append({
                "speaker": seg_speaker or "SPK_??",
                "start": seg["start"],
                "end": seg["end"],
                "text": text,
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
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("transcript", type=Path)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--speaker-map", type=Path, help="JSON object mapping labels to display names.")
    parser.add_argument("--max-gap", type=float, default=1.2)
    args = parser.parse_args()
    data = json.loads(args.transcript.read_text(encoding="utf-8"))
    speaker_map = json.loads(args.speaker_map.read_text(encoding="utf-8")) if args.speaker_map else None
    output = args.output or args.transcript.with_name("session_notes.md")
    write_markdown(collapse_by_speaker(data, speaker_map, max_gap=args.max_gap), output)
    print("Wrote", output)

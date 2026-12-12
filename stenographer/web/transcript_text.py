"""Render a readable transcript without dropping its source anchors."""


def transcript_text(session):
    lines = [" ".join(session["title"].splitlines()), ""]
    for segment in session["segments"]:
        minutes, remainder = divmod(segment["start_ms"], 60_000)
        hours, minutes = divmod(minutes, 60)
        seconds, milliseconds = divmod(remainder, 1000)
        text = segment["text"].strip().replace("\n", "\n    ")
        lines.append(f"[{hours:02}:{minutes:02}:{seconds:02}.{milliseconds:03}] [{segment['id']}] {text}")
    return ("\n".join(lines) + "\n").encode("utf-8")

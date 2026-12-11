"""Prepare a seekable MP3 while retaining the uploaded WAV until publication."""

import json
import math
import os
import subprocess

from ..contracts.worker import MAX_AUDIO_BYTES


def sync_directory(path):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def audio_info(path, format_name):
    output = subprocess.run(
        ["ffprobe", "-v", "error", "-protocol_whitelist", "file", "-f", format_name,
         "-select_streams", "a:0", "-show_entries", "stream=channels:format=duration",
         "-of", "json", str(path)],
        check=True, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=30,
    )
    metadata = json.loads(output.stdout)
    duration = float(metadata["format"]["duration"])
    channels = metadata["streams"][0]["channels"]
    if not math.isfinite(duration) or duration <= 0 or channels not in (1, 2):
        raise ValueError("Expected a valid mono or stereo recording.")
    return duration, channels


def encode_wav(source, destination, bitrate):
    duration, channels = audio_info(source, "wav")
    subprocess.run(
        ["nice", "-n", "10", "ffmpeg", "-nostdin", "-v", "error", "-xerror", "-y",
         "-protocol_whitelist", "file", "-f", "wav", "-threads", "1", "-i", str(source),
         "-map", "0:a:0", "-map_metadata", "-1", "-filter_threads", "1", "-threads", "1",
         "-c:a", "libmp3lame", "-b:a", f"{bitrate}k", "-fs", str(MAX_AUDIO_BYTES),
         "-f", "mp3", str(destination)],
        check=True, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=1800,
    )
    converted_duration, converted_channels = audio_info(destination, "mp3")
    if converted_channels != channels or abs(converted_duration - duration) > 0.15:
        raise ValueError("Compressed audio did not preserve channel count and duration.")
    with destination.open("rb") as stream:
        os.fsync(stream.fileno())
    return duration, channels

"""Prepare a seekable MP3 while retaining the uploaded audio until publication."""

import json
import math
import os
import subprocess

from ..contracts.worker import MAX_AUDIO_BYTES

MP3_INPUT_FORMATS = {"wav", "mp3", "w64"}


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


def encode_mp3(source, destination, bitrate):
    source_format = source.suffix.removeprefix(".")
    if source_format not in MP3_INPUT_FORMATS:
        raise ValueError("Expected WAV, Wave64, or MP3 audio.")
    duration, channels = audio_info(source, source_format)
    mono = bitrate == 48
    output_format = ["-ac", "1", "-ar", "32000"] if mono else []
    subprocess.run(
        ["nice", "-n", "10", "ffmpeg", "-nostdin", "-v", "error", "-xerror", "-y",
         "-protocol_whitelist", "file", "-f", source_format, "-threads", "1", "-i", str(source),
         "-map", "0:a:0", "-map_metadata", "-1", "-filter_threads", "1", "-threads", "1",
         "-c:a", "libmp3lame", "-b:a", f"{bitrate}k", *output_format, "-fs", str(MAX_AUDIO_BYTES),
         "-f", "mp3", str(destination)],
        check=True, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=1800,
    )
    converted_duration, converted_channels = audio_info(destination, "mp3")
    if converted_channels != (1 if mono else channels) or abs(converted_duration - duration) > 0.15:
        raise ValueError("Compressed audio has an unexpected channel count or duration.")
    with destination.open("rb") as stream:
        os.fsync(stream.fileno())
    return duration, channels

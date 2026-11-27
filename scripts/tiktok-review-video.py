#!/usr/bin/env python3
"""Encode a real OBS capture for upload to TikTok App Review."""
import json
import math
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory

LIMIT = 50_000_000
TARGET = 45_000_000


def run(command, **kwargs):
    return subprocess.run(command, check=True, **kwargs)


def probe(path):
    return json.loads(run([
        "ffprobe", "-v", "error", "-protocol_whitelist", "file,pipe",
        "-show_entries", "format=duration:stream=codec_type,codec_name,width,height",
        "-of", "json", str(path),
    ], stdout=subprocess.PIPE, text=True).stdout)


def encode(source, destination):
    if not source.is_file() or source.suffix.lower() not in {".mkv", ".mp4", ".mov"}:
        raise ValueError("Choose a local OBS MKV or MP4 recording, or a MOV recording.")
    if destination.suffix.lower() != ".mp4" or os.path.lexists(destination):
        raise ValueError("Choose a new output file ending in .mp4.")
    info = probe(source)
    duration = float(info["format"]["duration"])
    streams = info["streams"]
    if not math.isfinite(duration) or duration <= 0 or not any(s["codec_type"] == "video" for s in streams):
        raise ValueError("The input needs a playable video stream and a known duration.")
    audio = any(s["codec_type"] == "audio" for s in streams)
    bitrate = min(2200, int(TARGET * 8 / duration / 1000) - (96 if audio else 0))
    if bitrate < 500:
        raise ValueError("Trim the recording to the relevant review steps for readable output under 50 MB.")
    with TemporaryDirectory(prefix=".y4-tiktok-review-", dir=destination.parent) as directory:
        work = Path(directory)
        output = work / "review.mp4"
        command = [
            "ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error",
            "-protocol_whitelist", "file,pipe", "-i", str(source),
            "-map", "0:v:0", "-map_metadata", "-1", "-map_chapters", "-1",
            "-vf", "fps=25,scale=w='min(1440,iw)':h='min(900,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
            "-c:v", "libx264", "-threads", "2", "-preset", "fast", "-pix_fmt", "yuv420p",
            "-b:v", f"{bitrate}k", "-passlogfile", str(work / "pass"),
        ]
        run(command + ["-pass", "1", "-an", "-f", "null", "-"])
        audio_args = ["-map", "0:a:0", "-c:a", "aac", "-b:a", "96k"] if audio else ["-an"]
        run(command + ["-pass", "2", *audio_args, "-movflags", "+faststart", str(output)])
        result = probe(output)
        size = output.stat().st_size
        if not 0 < size < LIMIT or not any(s.get("codec_name") == "h264" for s in result["streams"]):
            raise ValueError("The encoded recording did not pass MP4 or size verification.")
        if abs(float(result["format"]["duration"]) - duration) > 1:
            raise ValueError("The encoded recording duration did not match the original.")
        os.link(output, destination)
        print(f"Verified H.264 MP4: {destination} ({size:,} bytes, {duration:.1f} seconds)")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit("Usage: python3 scripts/tiktok-review-video.py INPUT.mkv OUTPUT.mp4")
    try:
        encode(Path(sys.argv[1]).absolute(), Path(sys.argv[2]).absolute())
    except (KeyError, OSError, ValueError, subprocess.CalledProcessError) as error:
        sys.exit(str(error))

"""Settings and wire limits used by both Stenographer processes."""

PROFILES = {
    "gpu": ("large-v3", "cuda", "float16", 8),
    "cpu": ("small", "cpu", "int8", 4),
}
EVENT_PREFIX = "STENOGRAPHER "
JOB_API = "/api/worker/v1/jobs"
LEASE_SECONDS = 180
MAX_AUDIO_BYTES = 2 * 1024**3

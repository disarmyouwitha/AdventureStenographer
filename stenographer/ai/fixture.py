"""A deterministic development provider for entirely synthetic examples."""

import re

from .contracts import FIXTURE_CONFIG, PROMPT_VERSIONS, SCHEMA_VERSION, GenerationRequest
from ..world.demo import mock_extract


class FixtureProvider:
    name = FIXTURE_CONFIG["provider"]

    def generate(self, request: GenerationRequest) -> list:
        if (request.model != FIXTURE_CONFIG["model"] or request.schema_version != SCHEMA_VERSION
                or PROMPT_VERSIONS.get(request.task) != request.prompt_version):
            raise ValueError("Unsupported fixture configuration.")
        if request.task == "extract":
            return mock_extract(request.context)
        return proofread(request.context)


def proofread(context):
    proposals = []
    lines = context["segments"]
    place_spellings = {row["preferred"] for row in context["aliases"] if row["term"].casefold() == "low lanturn"}
    place_hint = next(iter(place_spellings)) if len(place_spellings) == 1 else None
    for index, line in enumerate(lines):
        if not line["editable"]:
            continue
        segment = line["segment_id"]
        common = {"segment_id": segment, "segment_revision": line["segment_revision"]}
        # These rules are deliberately specific to the fictional fixture.
        match = re.search(r"\btide compas\b", line["text"], re.IGNORECASE)
        replacement = "tide compass"
        reason = "The synthetic scene describes a navigational instrument."
        if not match and place_hint and line["text"].casefold().startswith("my notes say "):
            match = re.search(r"\blow lanturn\b", line["text"], re.IGNORECASE)
            replacement = place_hint
            reason = "The scoped campaign alias supplies the spelling of this location."
        if match:
            proposals.append({**common, "kind": "word_correction", "start": match.start(), "end": match.end(),
                              "original": match.group(), "replacement": replacement, "evidence": [segment], "reason": reason})
        if index and line["speaker_label"] and line["speaker_label"] == lines[index - 1]["speaker_label"]:
            previous = lines[index - 1]
            if previous["text"].endswith("?") and line["text"].lower().startswith(("yes", "no,", "no.")):
                proposals.append({**common, "kind": "speaker_boundary", "evidence": [previous["segment_id"], segment],
                                  "reason": "A question and reply share a diarization label. Listen to verify the turn."})
    return proposals

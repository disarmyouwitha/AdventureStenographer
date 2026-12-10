import unittest

from stenographer.post import collapse_by_speaker, fmt_ts


class MarkdownGroupingTests(unittest.TestCase):
    def test_timestamp_rounding_carries_into_next_second(self):
        self.assertEqual(fmt_ts(3599.9999), "01:00:00.000")

    def test_preserves_speaker_changes_and_splits_after_pause(self):
        blocks = collapse_by_speaker({"segments": [{
            "start": 0.0,
            "end": 4.0,
            "speaker": "SPEAKER_00",
            "words": [
                {"start": 0.0, "end": 0.3, "word": "Hello"},
                {"start": 0.3, "end": 0.6, "word": "there."},
                {"start": 0.6, "end": 0.9, "word": "Hi!", "speaker": "SPEAKER_01"},
                {"start": 3.0, "end": 4.0, "word": "Continuing.", "speaker": "SPEAKER_01"},
            ],
        }]}, speaker_map={"SPEAKER_00": "Example speaker"})
        self.assertEqual([(block["speaker"], block["text"]) for block in blocks], [
            ("Example speaker", "Hello there."),
            ("SPEAKER_01", "Hi!"),
            ("SPEAKER_01", "Continuing."),
        ])

    def test_missing_word_times_fall_back_to_segment_without_reordering(self):
        transcript = {"segments": [{
            "start": 1.0,
            "end": 4.0,
            "text": "Dial 555 now.",
            "words": [
                {"start": 1.1, "end": 1.3, "word": "Dial"},
                {"start": None, "end": None, "word": "555"},
                {"start": 3.0, "end": 3.4, "word": "now."},
            ],
        }]}
        self.assertEqual(collapse_by_speaker(transcript), [
            {"speaker": "SPK_??", "start": 1.0, "end": 4.0, "text": "Dial 555 now."},
        ])
        self.assertIsNone(transcript["segments"][0]["words"][1]["start"])


if __name__ == "__main__":
    unittest.main()

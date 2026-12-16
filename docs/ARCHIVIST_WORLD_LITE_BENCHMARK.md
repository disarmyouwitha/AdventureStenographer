# Archivist World Lite benchmark

The inputs were Ranna's 63-transcript shared corpus and approved World version
`87121f35ac189d253cd6699de3d891caaa294440aff8840459096f6c3e347f40`.
Both arms used fresh SDK threads, the same ChatGPT-authenticated DM profile,
the same reasoning setting, and the same transcript and analysis files. The
legacy arm used the canonical starting index. The World Lite arm used the new
profiles and indexes with the canonical files available as fallback. Each
question ran once per arm, with up to three concurrent turns. The Player
Codex profile did not report an authenticated ChatGPT account during the
initial attempt. These measurements came from the DM profile.

## Export size

Token counts use the same `o200k_base` tokenizer for every file, summed per
file. These measure export size. The SDK usage below measures actual
research turns and includes cached input tokens.

| Component | Files | Bytes | Tokens |
| --- | ---: | ---: | ---: |
| Canonical `campaign.json` | 1 | 8,459,545 | 3,963,203 |
| Legacy `world-records.jsonl` | 1 | 4,332,849 | 2,024,706 |
| World Lite index | 1 | 68,159 | 18,645 |
| Character profiles | 161 | 157,700 | 40,306 |
| Creature profiles | 90 | 35,510 | 9,130 |
| Faction profiles | 32 | 21,628 | 5,110 |
| Item profiles | 314 | 144,476 | 35,531 |
| Location profiles | 174 | 95,976 | 23,374 |
| Other profiles | 58 | 37,152 | 8,625 |
| Player profiles | 8 | 6,048 | 1,551 |
| Relationships | 1 | 62,576 | 15,708 |
| Timeline | 1 | 202,664 | 49,843 |
| **Primary World Lite files** | **840** | **831,889** | **207,823** |
| Evidence lookup | 1 | 1,306,772 | 726,091 |
| **World Lite including evidence** | **841** | **2,138,661** | **933,914** |

World Lite's primary files use 89.7% fewer tokens than the legacy index.
Including the evidence lookup, the projection uses 53.9% fewer tokens.
Both canonical exports and the original transcript corpus remain available.

## Coverage and evidence

The audit matched 837 profiles and 66 alias operations to the approved World.
It confirmed coverage of all 2,475 active statements, including 1,421 claims,
345 directed relationships, and 709 events. It checked each statement's
original support classification and all 18,755 exported evidence entries
against their canonical record and transcript anchors. Superseded records
remain in the canonical history. Source timestamps and session/run pairs
resolved for every entry in this snapshot.

## Paired research

| Question | Legacy seconds | Lite seconds | Legacy SDK tokens | Lite SDK tokens | Answer review |
| --- | ---: | ---: | ---: | ---: | --- |
| Identify a character's player | 43.74 | 26.66 | 159,282 | 80,773 | Same player, with distinct supporting scenes. Lite retained the spelling uncertainty. |
| Reconstruct a magic item's inventory | 75.26 | 69.24 | 162,382 | 217,837 | Same likely inventory and explicit uncertainty for two entries. |
| Explain a character's family relationship | 39.27 | 38.07 | 117,663 | 100,832 | Both grounded the relationship in the character's own words. |
| Reconstruct a specific historical scene | 41.37 | 36.33 | 91,762 | 118,954 | Both identified the correct participants and actions. |
| Compare two possibly identical artifacts | 54.32 | 46.62 | 121,970 | 103,826 | Both retained uncertainty about physical identity and provenance. |
| Count active records by type | 30.16 | 12.69 | 77,447 | 42,270 | Both returned all five exact totals. |

All 25 legacy links and all 29 Lite links resolved to the cited run and
segment. Every printed timestamp matched its transcript anchor to the
displayed second. Citation review checked the core findings against dialogue.
In the artifact case, both answers described an already approved inference
as pending review. The final Lite instructions clarify that approval status
and evidentiary certainty are separate. The benchmark figures predate that
wording change.

Summed turn time fell from 284.12 to 229.61 seconds (19.2%) and summed SDK
usage fell from 730,506 to 664,492 tokens (9.0%). Lite used more tokens for
the inventory and scene questions. These single samples show the trade-off
on this corpus. Repeat each pair before treating the measured differences as
stable performance targets.

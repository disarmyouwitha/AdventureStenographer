# Blackwater v2-full-001

Cleanroom processed 9,866 synthetic transcript segments across three sessions
on isolated StenoLab. Ranna approved 151 operations. All segment IDs and
timestamps survived reconstruction, and all 419 cumulative evidence references
resolved. The frozen evaluator scored 40 of 52 required findings automatically
and 47 of 52 after separate semantic adjudication. The five remaining
disagreements concern evidence certainty. The four named negative controls
produced zero flags. The evaluator left 40 other final statements unjudged.

The approved World retained the Mara and Moth identity, tracked the brass
tide key from Iona through Sable back to Tamsin, and kept the silver compass
with Sable. The run recorded one council reward paid in Session 3, and left
the note author and the debt unresolved. The automatic rules missed several
findings expressed as paraphrases or divided across records, including the
wooden bridge washing downstream and the two sibling relationships.

## Run record

| Session | Source segments | Approved operations | Time for successful attempt | Attempts |
| --- | ---: | ---: | ---: | ---: |
| 1 · The Silent Bell | 3,285 | 73 | 168.3 s | 1 |
| 2 · The Drowned Archive | 3,228 | 47 | 174.2 s | 1 |
| 3 · The Thirteenth Toll | 3,353 | 31 | 183.2 s | 2 |

Session 1 received an empty World. Sessions 2 and 3 received the approved
snapshot from the preceding session. Verification matched the input-memory
hashes byte for byte to the archived snapshots and replayed approved
operations to verify each World.

Session 3 initially failed because the reward transfer included a fourth
`beneficiary` role. The contract allows only the item, giver, and recipient
roles on item transfers. The failed proposal and its 171.0-second validation
report are preserved. The operator resumed the same session from the same
approved Session 2 World. The worker, model selection, instructions, fixture,
and gold were identical on both attempts. The successful proposal passed the
normal worker and review validators before approval.

Four of the five support mismatches compare a directly heard NPC statement
with its reported in-world content. The ledger case illustrates the reverse.
The entry's wording was observed while its account of authorization remained
unverified. The frozen scores keep those mismatches, even where the underlying
fact appears in the World.

## Files

- [Extraction manifest and configuration](manifest.json)
- [Verified replay and snapshot hashes](verification.json)
- [Session 1](session-001), [Session 2](session-002), and [Session 3](session-003) raw and staged proposals, approved operations, validation reports, prior and resulting Worlds, and Cleanroom output
- [Automatic evaluation](automatic-evaluation.json) and [automatic report](automatic-report.md)
- [Independent adjudications](adjudications.json), [replayed evaluation](evaluation.json), and [report](report.md)
- [Frozen gold](../../gold/v2-full/facts.tsv) and [fixture metadata](../../gold/v2-full/manifest.json)

The model setting was the pinned CLI default, with no worker model or reasoning
override. The deployed worker did not retain the provider-resolved model name
or token usage. The extraction manifest records the original harness revision
and worker instruction hashes. The resume implementation was committed at
`16372b7`.

## Replay scoring

Copy the result directory before rerunning the evaluator. The command writes
`evaluation.json` and `report.md` in the selected directory. It does not start
Codex. For the automatic score, omit the adjudications argument.

```sh
python3 benchmarks/blackwater/evaluator.py <copied-result-directory> \
  --adjudications <copied-result-directory>/adjudications.json
```

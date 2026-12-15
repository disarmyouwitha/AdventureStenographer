# Phase 3A · Evidence and certainty audit

The v1 contract can represent an observed assertion and its reported content as
separate records. It can later correct the content while keeping the assertion
in current World and the old proposition in history. The smallest experiment
is a wording-only clarification to the StenoLab extraction instructions.
Keep the JSON contract, MySQL schema, and UI as they are for this experiment.

## What the contract supports

| Layer | Current behavior and consequence |
| --- | --- |
| Statement | An `event` can record a witnessed admission using `event_type` and a speaker participant. A separate `claim` or relationship can state what the speaker alleges. A directly inspected document can have a claim about its wording separate from the document's allegation. |
| Support | The five labels live on the whole statement. `observed` and `reported` refer to evidence, while `unresolved` describes an epistemic state. A single label can work if each record has one proposition. It becomes ambiguous when its text combines what happened, who said what, and what was established. Approval records a review decision independently of support. |
| Evidence | Each citation is a session, run, and segment triple. A proposal can cite only its own canonical source. The validator checks that anchors exist and IDs resolve. It cannot determine whether a citation entails a proposition. There is no structured witness, document, or evidentiary relation on a citation. Attribute the source in the statement text or event participants and use shared anchors where they really support both records. |
| Supersession | `correct` and `retract` use a new ID and target a current statement from input memory. The active projection replaces or removes the target. Approved history retains the original evidence and provenance. A correction can cite new evidence and reach older evidence via `supersedes`. The validator checks the reference and uniqueness but does not guarantee that the old and new records concern the same proposition. |
| Persistence | MySQL stores proposals and approved decisions as JSON text. World projects the approved operations in session order and exports active statements, full history, and `introduced_in_session` / `approved_at` provenance. Approval time is distinct from when the fictional event happened or was learned. |

The code paths checked were [validator](../../../stenographer/investigation/changes.py),
[review and projection](../../../stenographer/web/campaign.py), and
[persistence](../../../stenographer/persistence/migrations/010_campaign_review.sql).
The fetched `main` revision `80fc417` uses the same statement and persistence
contracts. StenoLab replay used the deployed release `9720d03`.

## Independent baseline review

I checked the original fixture lines reconstructed from the canonical source
and stable segment IDs, then compared the archived operation and its evidence.
The linked transcript views are navigation copies. These judgments concern
the five disputed findings only.

| Finding | What the canonical evidence establishes | Judgment |
| --- | --- | --- |
| Milk Steps geography | At 00:47:12–00:47:15 a woman identifies the steps. The next segment places East Quay and the weighhouse, with no new speaker label. It can be a continuation or narration. [Session 1](../results/blackwater-v2-full-001/session-001/output/transcript.txt#L841) | **Rubric ambiguity.** Both geographic relations were extracted and cited. `reported` is defensible given the attribution boundary. `observed` would need an unambiguous narration or firsthand map/site check. |
| Ledger authorization | At 00:51:14–00:51:38 the party reads an order attributed to Marr. Pell will attest only to the wording and explicitly withholds authentication. An instruction to transfer does not establish completed delivery. [Session 2](../results/blackwater-v2-full-001/session-002/output/transcript.txt#L949) | **Evaluator scope mismatch.** `s2-order` correctly marks the wording as observed. The nearby unresolved claim `s2-signature` correctly denies established authorization or delivery. The matcher grades the wording record against reported attribution. The substance is present across the two records. |
| Nessa's confession | At 00:41:31 the scene directly presents Nessa saying she took the clapper and was paid. That establishes the confession and attributes the theft to her account. [Session 3](../results/blackwater-v2-full-001/session-003/output/transcript.txt#L766) | **Representation gap.** `s3-removal`, a reported `theft` event, preserves the wording and avoids treating theft as witnessed. It does not preserve the witnessed confession as a distinct event that could survive later disproof of the theft. |
| Elric's admission | At 00:41:35–00:41:39 Elric says he paid Nessa. Both accounts support the report. Neither account is a witnessed payment, and the claimed motive is separate. [Session 3](../results/blackwater-v2-full-001/session-003/output/transcript.txt#L767) | **Representation gap.** The reported `payment` record captures the content and corroborating speakers. An observed admission event would preserve the witnessed act independently. A rubric expecting observed payment itself would overstate the evidence. |
| Jory Fen's command | At 01:07:14 an officer identifies Fen as captain of the Blackwater town watch. Sable asks how to spell his name. Fen later takes Elric into custody, which supports authority in the scene without independently establishing the precise appointment. [Session 3](../results/blackwater-v2-full-001/session-003/output/transcript.txt#L1186) | **Rubric ambiguity.** The formal role was captured as a `reported` relationship sourced to the officer. The arrest is separately observed. The frozen `observed` label is stronger than the cited support for the appointment. |

The five disputed contents were captured. Two cases merit changing how important
utterances are represented. One case exposes a matcher that selects the wrong
proposition, and two expose ambiguity in the rubric. The original **40/52
automatic** and **47/52 adjudicated** results remain the published baseline.
This review is not a rescore of all findings or the unjudged statements.

## Proposed lab-only change

Replace the sentence that describes `support` with a clarification along these
lines, after review.

> Set support for the exact proposition stated by this record. Use observed for an act the party witnessed, what was directly inspected, or what the GM narrates as established in-world. Use reported for what a character or document asserts when its contents are not independently established. Identify the speaker or document in the record and cite the segments that support that proposition. Treat player guesses as speculative and material conflicts without a resolution as unresolved. For an important admission, preserve a witnessed admission event and a separate claim about the alleged act when later evidence could change their status independently. When later evidence changes a claim, correct or retract that claim and cite what changed it.

A compact example using v1 fields follows. The probe contains complete valid
records, including exact synthetic citation triples.

| ID and type | Support and content | Evidence or lifecycle |
| --- | --- | --- |
| `heard-tern` event with Tern as speaker | Observed confession to opening the floodgate | Session 1 direct scene anchor |
| `tern-opened` claim | Reported allegation that Tern opened it | Session 1 confession and witness anchors |
| `vey-opened` claim | Observed via authoritative GM correction that Vey opened it | Session 2 anchors, `supersedes: tern-opened` |
| `read-warrant` claim | Observed wording on the posted warrant | Session 1 inspection anchor stays valid |
| `reeve-ordered` claim | Reported attribution by a warrant with uncertain provenance | Session 1 inspection anchor |
| `forged-warrant` claim | Observed authoritative disclosure of forgery | Session 2 anchor, `supersedes: reeve-ordered` |

There is no need for a dedicated assertion record for routine dialogue. A
typed assertion-to-claim link would help machine queries across records with
different anchors. Current evidence and attributed text suffice for this trial.
An optional field would still fail the v1 validator's exact field checks on
existing readers and workers. Defer any such contract version or MySQL work
until the held-out extraction results show a need.

## StenoLab probe and next comparison

The [held-out probe](evidence_probe.py) ran in memory against the deployed
StenoLab validator and World replay. It used synthetic approved rows to exercise
the real history projection and carry-forward shape, without touching the
lab's stored World. The [recorded result](probe-result.json) confirms the
observed confession and observed warrant wording remain active after their
contents are superseded. The probe also models conflicting witnesses and
authoritative narration. Its semantic negative control cites the party seeing
an open gate to claim the party saw Tern open it. The validator accepts that
existing anchor. A semantic review rejects the inference, while a nonexistent
anchor fails the validator outright.

This is a representability result, not a measure of model behavior. The
next comparison would run the same unexposed two-session input twice in
StenoLab, once with the pinned baseline instructions and once with the
clarification alone. Freeze a separate rubric that scores content, witnessed
assertion, source attribution, support, semantic entailment, and retention
after correction. Keep the disputed baseline labels and score file untouched.
Record any evaluation rule change separately, and check the existing identity,
custody, and negative controls before comparing extraction results. The live
instructions, archived baseline, and production were left alone. No Phase 3B
work was started.

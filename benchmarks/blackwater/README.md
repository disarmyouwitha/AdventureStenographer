# Blackwater and StenoLab

StenoLab serves an invite-only library at [stenolab.ranna.ink](https://stenolab.ranna.ink). Its library contains the three Blackwater sessions. All transcript timing is synthetic. No audio was created or transcribed.

## Deployment

The lab runs as Unix user `stenolab`. Its web service listens on loopback port 8766 and its investigation service targets that port explicitly. Nginx blocks both worker APIs on the public lab hostname. The investigation service accepts manual requests and has its own token. No Wintermute token is configured.

| Resource | Location |
| --- | --- |
| Services | `stenolab.service`, `stenolab-investigation.service` |
| Releases | `/opt/stenolab/releases/` and `/opt/stenolab/current` |
| Dedicated runtime and database client | `/opt/stenolab/runtime/` and `/opt/stenolab/deps/` |
| MySQL schema and accounts | `stenolabblackwater`, `stenolab_web@localhost`, `stenolab_ddl@localhost` |
| Settings and credentials | `/etc/stenolab/` |
| Media, analysis and Codex home | `/var/lib/stenolab/media`, `/var/lib/stenolab/analysis`, `/var/lib/stenolab/codex-home` |
| Operator harness | `/opt/stenolab/operator/` |
| Preserved benchmark runs | `/var/lib/stenolab-reports/`, root-only |
| TLS challenge directory | `/var/lib/stenolab-acme/` |

Use the [lab service files](../../deploy/gandi/stenolab) and the [existing MySQL migration workflow](../../deploy/gandi/mysql.md). Grant the runtime account only SELECT, INSERT, UPDATE and DELETE on the lab schema. Give DDL privileges only to its separate migration account. Keep both JSON configs private. Initialize the lab before its first launch and record its new campaign UUID in root-controlled `/etc/stenolab/allowlist.json` with the exact schema, media root, analysis root and loopback worker API. Grant operator membership with `stenographer.web.access` and generate lab-only credentials with `htpasswd`.

Publish application-only releases with `git archive <revision> stenographer`. Keep all gold and evaluation data outside the app release. The worker mounts its runtime read-only. The lab account cannot read the production home, production investigation state or operator report storage. Both lab namespaces were checked with a read denial test using a harmless sentinel. Archivist is disabled in the lab.

The baseline used the same Codex CLI build and default model and reasoning settings as production. The worker instruction and contract files matched production byte for byte. The lab uses a separately stored ChatGPT session on the authorized subscription. The benchmark bootstrap borrowed the short-lived access credential and omitted the production refresh token. Sign in to the lab Codex home separately before that credential expires. Shared subscription limits apply to both instances. Keep API key variables unset.

The worker stays paused between benchmark runs. A lab-only deploy can switch `/opt/stenolab/current` to a previous compatible release and restart the two lab units. To take the lab offline, stop those units, remove the lab Nginx symlink, run `nginx -t`, then reload Nginx. The separate TLS certificate uses the lab challenge directory for renewal.

## Import, run, reset and evaluate

Run operator commands as root on Ranna. The CLI checks the allowlist, schema grants, campaign ID and resolved paths before operating. The run command releases the lab pause for its explicitly queued sessions and restores it on exit. The command stages each proposal through the worker and applies only proposals accepted by the normal review validator. A rejected proposal halts the run and retains the validation error and raw proposal when available.

```sh
sudo env PYTHONPATH=/opt/stenolab/current /home/ubuntu/.local/share/stenographer/mysql/production-venv/bin/python \
  /opt/stenolab/operator/runner.py import
sudo env PYTHONPATH=/opt/stenolab/current /home/ubuntu/.local/share/stenographer/mysql/production-venv/bin/python \
  /opt/stenolab/operator/runner.py run /var/lib/stenolab-reports/<new-run> --revision <git-sha> --gold-digest <sha256>
sudo env PYTHONPATH=/opt/stenolab/current /home/ubuntu/.local/share/stenographer/mysql/production-venv/bin/python \
  /opt/stenolab/operator/runner.py reset --confirm <current-lab-campaign-uuid>
```

Get the current UUID from the lab allowlist. Reset stops only the lab services, recreates the allowlisted schema with the migration account, clears the two lab state roots, preserves active operator memberships, and initializes a new campaign UUID. Reports stay in their separate directory. Keep the lab paused and verify that no other operator is working in it before a reset.

After copying a saved run out of the root-only Ranna report directory, evaluate it locally.

```sh
python3 benchmarks/blackwater/evaluator.py <local-run-directory>
python3 benchmarks/blackwater/evaluator.py <local-run-directory> --adjudications <adjudications.json>
python3 -m unittest benchmarks.blackwater.test_evaluator stenographer.investigation.test_investigation
```

Independent adjudication files map session numbers and gold IDs to objects with `status`, `records` and `reason`. They can come from a human reviewer or a separate evaluation agent. The evaluator verifies the frozen gold digest and references to approved records. It neither starts Codex nor alters saved proposals and Worlds.

## Fixture and results

The original package was unavailable. The versioned replacement `v1-short` has 29, 27 and 26 segments with about four minutes of simulated duration each. The production catalog median is 3,075 segments. Four sampled production sessions ran 164 to 268 minutes and had median segment durations of 1.7 to 2.0 seconds. The short fixture supports a correctness smoke test. Representative long-session performance and Phase 3 comparisons remain open.

Each text line maps to one segment. The existing normalizer derives segment IDs from a fixed session namespace, source hash and timestamps. Session IDs derive from the fixture version and session number. Run IDs also incorporate the source digest. Package IDs change when the fixture is rebound to a newly initialized lab campaign. Gold was authored and committed before extraction. Its first six fields are gold ID, introduction session, source line numbers, certainty, lifecycle, and fact kind. Every positive fact is required for this fixture. Negative rows represent prohibited conclusions.

Run `blackwater-v1-short-001` preserves the extraction manifest, raw and staged proposals, per-session approved operations, previous and resulting Worlds, validation reports, and published outputs. The execution verified that each run received exactly the previous approved World. The worker did not retain token usage or the provider-resolved model name. No token or billing estimates were inferred.

The evaluator reports automatic scores and separately replayable adjudications, including misses, ambiguities, confidence differences, identity collisions, custody transitions, invalid citations, possible duplicate events and unjudged extras. It checks for the named negative controls. Ambiguous rows are excluded from adjudicated recall and remain in the required coverage denominator. Unjudged extra details do not count against adjudicated precision.


## Full-length replacement

`v2-full` regenerates The Bell Beneath Blackwater as three sequential synthetic
tabletop transcripts with a separate, frozen answer key. The sources in
`source/v2-full/` contain 48 scene outlines and independently authored story
cues. The generator uses those cues and the original short test's authored
dialogue for plot continuity. It composes surrounding investigation, equipment
handling, rules discussion and table interruptions from scene-specific props
and reusable dialogue patterns. Timing and breaks are simulated. This fixture
measures full-length coverage, including whether important information survives
many mundane exchanges. Evaluation of natural ASR errors and natural-table
dialogue still requires a separately sourced recording.

The answer key in `gold/v2-full/facts.tsv` has 52 required findings and four
negative controls. Its evidence is anchored in the opening, middle and final
thirds of each session. It covers identities and aliases, locations, item
custody, events, relationships, report versus observation, repeated recaps,
and contradictions left unresolved. The gold manifest freezes transcript
hashes, the answer-key hash, scene ranges and measured timing. Run the exact
same version and use the exact same answer key when comparing two configurations.

```sh
python3 benchmarks/blackwater/build_fixture.py --check
python3 -m unittest benchmarks.blackwater.test_fixture benchmarks.blackwater.test_evaluator
python3 -m benchmarks.blackwater.runner --fixtures benchmarks/blackwater/fixtures/v2-full   package --campaign-id <isolated-campaign-uuid> <new-output-directory>
```

The `package` command works offline. It binds the three transcript-only
packages to the supplied campaign UUID. The stable session, run and segment IDs
are independent of the campaign binding. Keep `source/` and `gold/` on the
operator/evaluation side and give the worker only the imported transcripts and
the prior approved World. Do not place the answer-key ZIP in Codex's work area.

For StenoLab, put `runner.py` and `build_fixture.py` alongside each other in
the private operator directory along with `fixtures/v2-full/`. Use an empty
lab campaign and pass `--fixtures /opt/stenolab/operator/fixtures/v2-full` before
`import` or `run`. Pass the full fixture's `gold_sha256` from its manifest.
The evaluator picks the matching answer key from the run manifest by default.
Keep the existing short baseline separately. Writing the new fixture does
not reset or launch the lab.

If a proposal fails validation, keep its raw output and retry with `run --resume`
and the original report path, fixture, revision, and gold digest. The harness
verifies the worker configuration and approved snapshots, retains the rejected
validation report, and starts at the first unfinished session.


The completed [v2-full baseline](results/blackwater-v2-full-001/README.md)
preserves the Ranna export, automatic evaluation, independent adjudications,
and final report for regression comparisons.

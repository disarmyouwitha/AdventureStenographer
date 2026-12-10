# World and semantic fixture

To try this locally, create the synthetic **Signal at Low Tide** campaign in a new directory and launch the existing web app:

```sh
python -m stenographer.world.demo /path/to/new-synthetic-data
python -m stenographer.web --world --data-dir /path/to/new-synthetic-data
```

Open the loopback address printed by the service. Under **World**, choose Mira, open the Tide Compass in Possessions, then follow an event's transcript citation. From the item history you can correct an earlier event with a reason and evidence. The correction keeps the original revision and flags subsequent item events for review. The three fictional sessions are unrelated to Echoes of Oblivion. Their expected scene results and negative examples are in `fixtures/signal-at-low-tide.json`. The loader creates a new local directory and never runs on server startup.

`World` persists campaign-scoped players, run-specific speaker mappings, portrayed characters, locations, items, factions and story entities. It records session sequence, event and relationship revisions, aliases and terminology, and citations. The browser currently exposes character and item exploration, plus ownership corrections. Other editing is through the domain methods. Canonical character IDs can be adopted from the Workshop without conflating their portrayed identity with a player or a diarization label.

`Semantic.context` accepts a registered session ID and selected stable segment IDs. The returned snapshot includes the source run, cleaned segment revisions, player/character links, matching canonical entities and vocabulary, prior relevant facts, and digests for source and context. `Semantic.stage` accepts typed entity, relationship or event proposals with exact in-snapshot citations, optional unresolved identity fields and uncertainty. It can re-submit the same snapshot and payload safely. Extraction code receives the snapshot and returns proposal data. `Semantic.decide` records a human decision, checks the current context revision and source, and applies accepted changes transactionally. A transcript or attribution edit flags affected evidence while preserving approved facts. The deterministic fixture extractor only exercises selected scenes. It is not intended as a general tabletop interpreter.

The World flag is opt-in. The hosted public proxy identity is excluded. Enabling World for a real group requires an authenticated proxy and the campaign membership and audience controls described in the spec. The browser review queue, general-purpose provider integration, entity merge tooling, and broader World views remain future work.

# World and semantic fixture

To try this locally, create the synthetic **Signal at Low Tide** campaign in a new directory and launch the existing web app:

```sh
python -m stenographer.world.demo /path/to/new-synthetic-data
python -m stenographer.web --world --data-dir /path/to/new-synthetic-data
```

Open the loopback address printed by the service. Under **World**, choose Mira, open the Tide Compass in Possessions, then follow an event's transcript citation. From the item history you can correct an earlier event with a reason and evidence. The correction keeps the original revision and flags subsequent item events for review. The three fictional sessions are unrelated to Echoes of Oblivion. Their expected scene results and negative examples are in `fixtures/signal-at-low-tide.json`. The loader creates a new local directory and never runs on server startup.

`World` persists campaign-scoped players, run-specific speaker mappings, portrayed characters, locations, items, factions and story entities. It records session sequence, event and relationship revisions, aliases and terminology, and citations. The browser exposes record creation, character and item exploration, and ownership corrections. Locations, factions, quests, mysteries and plots have a basic World record. Use **Add a relationship** on a World record to choose a compatible target and cite the source. A correction retains the earlier relationship revision and can mark a claim as disputed or retracted. Canonical character IDs can be adopted from the Workshop without conflating their portrayed identity with a player or a diarization label.

`Semantic.context` accepts a registered session ID and selected stable segment IDs. The returned snapshot includes the source run, cleaned segment revisions, player/character links, matching canonical entities and vocabulary, prior relevant facts, and digests for source and context. `Semantic.stage` accepts typed entity, relationship or event proposals with exact in-snapshot citations, optional unresolved identity fields and uncertainty. It can re-submit the same snapshot and payload safely. Extraction code receives the snapshot and returns proposal data. `Semantic.decide` records a human decision, checks the current context revision and source, and applies accepted changes transactionally. A transcript or attribution edit flags affected evidence while preserving approved facts. The deterministic fixture extractor only exercises selected scenes. It is not intended as a general tabletop interpreter.

For the Review walkthrough, start with a new demo directory and pass `--pending-transfer` to the demo loader. In **Review**, open the Tide Compass transfer and follow its source citation. Defer the proposal or select Ivo as the previous holder and record an approval reason. Approved ownership appears in World. Accepted and rejected proposals remain visible through the review filter with their human decision history. A changed source citation blocks approval until a fresh proposal is staged.

The World flag is opt-in. The hosted public proxy identity is excluded. Enabling World for a real group requires an authenticated proxy and the campaign membership and audience controls described in the spec. General-purpose provider integration, entity merge tooling, and broader World views remain future work.

## Set up an existing library

In a local `--world` preview, open **World → Set up your campaign**. Create the campaign name, register saved transcripts in narrative order, and adopt Workshop characters with their existing IDs. Adding or linking a player identity does not assign any diarization label. The setup control is available in local mode. Hosted setup awaits campaign administrative authorization.

## Follow the story in narrative order

**Timeline** shows confirmed events with their timestamps and transcript citations. Filter by a character, an item, an event type, or the last session you have reached. An event links to the related World record as it stood after that session. Change **View through session** on a character or item page to inspect possessions or ownership at another point. The present view retains retracted events and prior revisions in item history. Use **Record an event** to enter a human-confirmed event with a transcript line or a manual source note. Record later ownership changes as new events and use the original event's correction form for historical mistakes.

An alias can be limited to its source session in the narrative. Add a confirmed spelling or alias on its World record. Subsequent AI context includes matching aliases appropriate to that point in the story. A correction form can retain current citations or cite a fresh transcript line when the previous evidence has changed.

For an entity proposal that matches an existing record, select the canonical record in **Review**. The decision links the proposal to that identity and leaves the canonical record intact. General merge and redirect tooling remains separate.

**Search World** searches shared canonical records, aliases, and saved session titles. Results link to the underlying record or transcript. Transcript dialogue remains searchable within the Workshop.

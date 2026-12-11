# Development guidance

Read docs/SPEC.md before changing architecture. AdventureStenographer is ONE product spanning audio ingestion, transcript cleaning, world-aware AI, persistent world model and interactive exploration. Do not create a separate Adventure Log product or database.

Current priority: finish and qualify hosted ingestion, migrate existing hosted SQLite persistence to the owner's MySQL infrastructure without losing data, and improve transcript cleaning before semantic extraction. Preserve the existing web/worker protocol and useful functionality. Do not rewrite a framework solely to match a proposed stack.

Humans retain authority over speaker attribution and World canon. An operator can run full-session AI cleanup to apply routine text edits as audited, reversible revisions. Invited members can directly edit authorized shared records with revisions. Preserve source evidence, stable IDs, narrative history, revisions and verified corrections. Corrections must inform future extraction and flag affected dependencies without silently overwriting canon. Core browsing and editing must work without AI or the GPU worker.

Keep changes small and runnable. Never commit actual campaign data, secrets, audio or databases; use synthetic fixtures. Do not introduce unnecessary services or dependencies. Test changed behavior and critical import/security boundaries; avoid redundant documentation and speculative infrastructure. Record unresolved decisions rather than inventing requirements. Preserve existing hosted services and data; production migrations require tested backups and explicit cutover approval.

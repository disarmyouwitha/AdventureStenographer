CREATE TABLE IF NOT EXISTS world_campaigns (
    id CHAR(36) PRIMARY KEY,
    title VARCHAR(160) NOT NULL,
    revision INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS world_sessions (
    campaign_id CHAR(36) NOT NULL,
    id CHAR(36) NOT NULL,
    sequence INTEGER NOT NULL,
    title VARCHAR(160) NOT NULL,
    PRIMARY KEY (campaign_id, id),
    UNIQUE (campaign_id, sequence),
    FOREIGN KEY (campaign_id) REFERENCES world_campaigns(id)
);
CREATE TABLE IF NOT EXISTS world_entities (
    campaign_id CHAR(36) NOT NULL,
    id CHAR(36) NOT NULL,
    kind VARCHAR(16) NOT NULL CHECK (kind IN ('player','character','item','location','faction','quest','mystery','plot')),
    name VARCHAR(160) NOT NULL,
    description TEXT NOT NULL,
    character_role VARCHAR(4) CHECK (character_role IN ('pc','npc')),
    player_id CHAR(36),
    introduced_session_id CHAR(36),
    PRIMARY KEY (campaign_id, id),
    FOREIGN KEY (campaign_id) REFERENCES world_campaigns(id),
    FOREIGN KEY (campaign_id, player_id) REFERENCES world_entities(campaign_id, id),
    FOREIGN KEY (campaign_id, introduced_session_id) REFERENCES world_sessions(campaign_id, id)
);
CREATE TABLE IF NOT EXISTS world_terms (
    campaign_id CHAR(36) NOT NULL,
    id CHAR(36) NOT NULL,
    term VARCHAR(160) NOT NULL,
    term_key VARCHAR(500) NOT NULL,
    preferred VARCHAR(160) NOT NULL,
    entity_id CHAR(36),
    session_id CHAR(36),
    actor VARCHAR(120) NOT NULL,
    PRIMARY KEY (campaign_id, id),
    FOREIGN KEY (campaign_id, entity_id) REFERENCES world_entities(campaign_id, id),
    FOREIGN KEY (campaign_id, session_id) REFERENCES world_sessions(campaign_id, id),
    FOREIGN KEY (campaign_id) REFERENCES world_campaigns(id)
);
CREATE TABLE IF NOT EXISTS world_speakers (
    campaign_id CHAR(36) NOT NULL,
    session_id CHAR(36) NOT NULL,
    run_id VARCHAR(512) NOT NULL,
    speaker_label VARCHAR(160) NOT NULL,
    player_id CHAR(36) NOT NULL,
    PRIMARY KEY (campaign_id, session_id, run_id, speaker_label),
    FOREIGN KEY (campaign_id, session_id) REFERENCES world_sessions(campaign_id, id),
    FOREIGN KEY (campaign_id, player_id) REFERENCES world_entities(campaign_id, id)
);
CREATE TABLE IF NOT EXISTS world_events (
    campaign_id CHAR(36) NOT NULL,
    id CHAR(36) NOT NULL,
    session_id CHAR(36) NOT NULL,
    at_ms BIGINT NOT NULL CHECK (at_ms >= 0),
    ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
    revision INTEGER NOT NULL,
    needs_review INTEGER NOT NULL CHECK (needs_review IN (0, 1)),
    PRIMARY KEY (campaign_id, id),
    FOREIGN KEY (campaign_id, session_id) REFERENCES world_sessions(campaign_id, id)
);
CREATE TABLE IF NOT EXISTS world_event_revisions (
    campaign_id CHAR(36) NOT NULL,
    event_id CHAR(36) NOT NULL,
    revision INTEGER NOT NULL,
    kind VARCHAR(16) NOT NULL CHECK (kind IN ('acquisition','transfer','loss','destruction','occurrence')),
    title VARCHAR(160) NOT NULL,
    item_id CHAR(36),
    giver_id CHAR(36),
    recipient_id CHAR(36),
    state VARCHAR(12) NOT NULL CHECK (state IN ('confirmed','retracted')),
    actor VARCHAR(120) NOT NULL,
    reason TEXT NOT NULL,
    changed_at VARCHAR(40) NOT NULL,
    PRIMARY KEY (campaign_id, event_id, revision),
    FOREIGN KEY (campaign_id, event_id) REFERENCES world_events(campaign_id, id),
    FOREIGN KEY (campaign_id, item_id) REFERENCES world_entities(campaign_id, id),
    FOREIGN KEY (campaign_id, giver_id) REFERENCES world_entities(campaign_id, id),
    FOREIGN KEY (campaign_id, recipient_id) REFERENCES world_entities(campaign_id, id)
);
CREATE TABLE IF NOT EXISTS world_assertions (
    campaign_id CHAR(36) NOT NULL,
    id CHAR(36) NOT NULL,
    session_id CHAR(36) NOT NULL,
    revision INTEGER NOT NULL,
    needs_review INTEGER NOT NULL CHECK (needs_review IN (0, 1)),
    PRIMARY KEY (campaign_id, id),
    FOREIGN KEY (campaign_id, session_id) REFERENCES world_sessions(campaign_id, id)
);
CREATE TABLE IF NOT EXISTS world_assertion_revisions (
    campaign_id CHAR(36) NOT NULL,
    assertion_id CHAR(36) NOT NULL,
    revision INTEGER NOT NULL,
    subject_id CHAR(36) NOT NULL,
    predicate VARCHAR(24) NOT NULL,
    object_id CHAR(36) NOT NULL,
    state VARCHAR(12) NOT NULL CHECK (state IN ('confirmed','rumor','disputed','retracted')),
    actor VARCHAR(120) NOT NULL,
    reason TEXT NOT NULL,
    changed_at VARCHAR(40) NOT NULL,
    PRIMARY KEY (campaign_id, assertion_id, revision),
    FOREIGN KEY (campaign_id, assertion_id) REFERENCES world_assertions(campaign_id, id),
    FOREIGN KEY (campaign_id, subject_id) REFERENCES world_entities(campaign_id, id),
    FOREIGN KEY (campaign_id, object_id) REFERENCES world_entities(campaign_id, id)
);
CREATE TABLE IF NOT EXISTS world_runs (
    campaign_id CHAR(36) NOT NULL,
    id CHAR(36) NOT NULL,
    session_id CHAR(36) NOT NULL,
    source_digest CHAR(64) NOT NULL,
    context_digest CHAR(64) NOT NULL,
    context_revision INTEGER NOT NULL,
    extractor VARCHAR(120) NOT NULL,
    PRIMARY KEY (campaign_id, id),
    UNIQUE (campaign_id, session_id, source_digest, context_digest, extractor),
    FOREIGN KEY (campaign_id, session_id) REFERENCES world_sessions(campaign_id, id)
);
CREATE TABLE IF NOT EXISTS world_proposals (
    campaign_id CHAR(36) NOT NULL,
    id CHAR(36) NOT NULL,
    run_id CHAR(36) NOT NULL,
    kind VARCHAR(20) NOT NULL CHECK (kind IN ('entity','event','relationship')),
    signature CHAR(64) NOT NULL,
    source_key CHAR(64) NOT NULL,
    payload TEXT NOT NULL,
    uncertainty TEXT NOT NULL,
    status VARCHAR(12) NOT NULL CHECK (status IN ('pending','accepted','rejected','deferred')),
    needs_review INTEGER NOT NULL CHECK (needs_review IN (0, 1)),
    PRIMARY KEY (campaign_id, id),
    UNIQUE (campaign_id, run_id, signature),
    FOREIGN KEY (campaign_id, run_id) REFERENCES world_runs(campaign_id, id)
);
CREATE TABLE IF NOT EXISTS world_decisions (
    campaign_id CHAR(36) NOT NULL,
    proposal_id CHAR(36) NOT NULL,
    revision INTEGER NOT NULL,
    decision VARCHAR(12) NOT NULL CHECK (decision IN ('accepted','rejected','deferred')),
    actor VARCHAR(120) NOT NULL,
    reason TEXT NOT NULL,
    target_id CHAR(36),
    decided_at VARCHAR(40) NOT NULL,
    PRIMARY KEY (campaign_id, proposal_id, revision),
    FOREIGN KEY (campaign_id, proposal_id) REFERENCES world_proposals(campaign_id, id)
);
CREATE TABLE IF NOT EXISTS world_evidence (
    campaign_id CHAR(36) NOT NULL,
    id CHAR(36) NOT NULL,
    owner_kind VARCHAR(12) NOT NULL CHECK (owner_kind IN ('event','assertion','proposal')),
    owner_id CHAR(36) NOT NULL,
    owner_revision INTEGER NOT NULL,
    session_id CHAR(36) NOT NULL,
    run_id VARCHAR(512),
    segment_id CHAR(36),
    segment_revision INTEGER,
    start_ms BIGINT,
    excerpt TEXT NOT NULL,
    needs_review INTEGER NOT NULL CHECK (needs_review IN (0, 1)),
    PRIMARY KEY (campaign_id, id),
    FOREIGN KEY (campaign_id, session_id) REFERENCES world_sessions(campaign_id, id)
);

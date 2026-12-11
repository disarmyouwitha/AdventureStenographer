CREATE TABLE IF NOT EXISTS dm_note_revisions (
    campaign_id CHAR(36) NOT NULL,
    session_id CHAR(36) NOT NULL,
    revision INTEGER NOT NULL,
    body LONGTEXT NOT NULL,
    actor VARCHAR(120) NOT NULL,
    changed_at VARCHAR(40) NOT NULL,
    PRIMARY KEY (campaign_id, session_id, revision)
);

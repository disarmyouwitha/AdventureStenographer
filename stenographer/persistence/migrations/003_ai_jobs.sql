CREATE TABLE IF NOT EXISTS ai_jobs (
    id CHAR(36) PRIMARY KEY,
    batch_id CHAR(36) NOT NULL,
    session_id CHAR(36) NOT NULL,
    task VARCHAR(16) NOT NULL CHECK (task IN ('proofread','extract')),
    signature CHAR(64) NOT NULL UNIQUE,
    snapshot LONGTEXT NOT NULL,
    provider VARCHAR(80) NOT NULL,
    model VARCHAR(80) NOT NULL,
    status VARCHAR(12) NOT NULL CHECK (status IN ('queued','processing','completed','failed','cancelled')),
    lease CHAR(36),
    lease_expires DOUBLE,
    attempts INTEGER NOT NULL,
    result_digest CHAR(64),
    world_run_id CHAR(36),
    error_code VARCHAR(32),
    created_at VARCHAR(40) NOT NULL,
    updated_at VARCHAR(40) NOT NULL
);
CREATE TABLE IF NOT EXISTS ai_editorial (
    id CHAR(36) PRIMARY KEY,
    job_id CHAR(36) NOT NULL,
    signature CHAR(64) NOT NULL UNIQUE,
    session_id CHAR(36) NOT NULL,
    run_id VARCHAR(512) NOT NULL,
    segment_id CHAR(36) NOT NULL,
    source_revision INTEGER NOT NULL,
    kind VARCHAR(24) NOT NULL CHECK (kind IN ('word_correction','speaker_boundary')),
    evidence LONGTEXT NOT NULL,
    patch TEXT NOT NULL,
    note TEXT NOT NULL,
    status VARCHAR(12) NOT NULL CHECK (status IN ('pending','deferred','accepted','rejected')),
    revision INTEGER NOT NULL,
    FOREIGN KEY (job_id) REFERENCES ai_jobs(id)
);
CREATE TABLE IF NOT EXISTS ai_editorial_decisions (
    suggestion_id CHAR(36) NOT NULL,
    revision INTEGER NOT NULL,
    decision VARCHAR(12) NOT NULL CHECK (decision IN ('deferred','accepted','rejected')),
    actor VARCHAR(120) NOT NULL,
    reason TEXT NOT NULL,
    applied_revision INTEGER,
    decided_at VARCHAR(40) NOT NULL,
    PRIMARY KEY (suggestion_id, revision),
    FOREIGN KEY (suggestion_id) REFERENCES ai_editorial(id)
);

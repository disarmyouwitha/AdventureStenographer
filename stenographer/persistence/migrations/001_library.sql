CREATE TABLE IF NOT EXISTS library_settings (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    campaign_id CHAR(36) NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
    id CHAR(36) PRIMARY KEY,
    package_id CHAR(36) NOT NULL UNIQUE,
    run_id VARCHAR(512) NOT NULL UNIQUE,
    source_sha256 CHAR(64) NOT NULL UNIQUE,
    transcript_sha256 CHAR(64) NOT NULL,
    title TEXT NOT NULL,
    imported_at VARCHAR(40) NOT NULL,
    segment_count INTEGER NOT NULL,
    manifest LONGTEXT NOT NULL,
    transcript LONGTEXT NOT NULL,
    INDEX sessions_imported (imported_at, id)
);
CREATE TABLE IF NOT EXISTS session_trash (
    id CHAR(36) PRIMARY KEY,
    title TEXT NOT NULL,
    trashed_at VARCHAR(40) NOT NULL,
    snapshot LONGTEXT NOT NULL,
    assignments LONGTEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS characters (
    id CHAR(36) PRIMARY KEY,
    name VARCHAR(120) NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS character_assignments (
    session_id CHAR(36) NOT NULL,
    scope VARCHAR(8) NOT NULL CHECK (scope IN ('segment', 'speaker')),
    target VARCHAR(512) NOT NULL,
    revision INTEGER NOT NULL,
    character_id CHAR(36),
    changed_at VARCHAR(40) NOT NULL,
    PRIMARY KEY (session_id, scope, target, revision),
    FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE,
    FOREIGN KEY (character_id) REFERENCES characters(id)
);
CREATE TABLE IF NOT EXISTS dialogue_revisions (
    session_id CHAR(36) NOT NULL,
    segment_id CHAR(36) NOT NULL,
    revision INTEGER NOT NULL,
    text TEXT NOT NULL,
    changed_at VARCHAR(40) NOT NULL,
    actor TEXT NOT NULL,
    PRIMARY KEY (session_id, segment_id, revision),
    FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS recordings (
    sha256 CHAR(64) PRIMARY KEY,
    folder_id CHAR(36) NOT NULL,
    filename TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS jobs (
    id CHAR(36) PRIMARY KEY,
    filename TEXT NOT NULL,
    size BIGINT NOT NULL,
    speakers INTEGER,
    profile VARCHAR(16) NOT NULL,
    status VARCHAR(32) NOT NULL,
    message TEXT NOT NULL,
    warning TEXT,
    created_at VARCHAR(40) NOT NULL,
    updated_at VARCHAR(40) NOT NULL,
    started_at VARCHAR(40),
    run_id VARCHAR(512),
    session_id CHAR(36),
    INDEX jobs_queue (status, created_at, id)
);
CREATE TABLE IF NOT EXISTS job_transport (
    job_id CHAR(36) PRIMARY KEY,
    sha256 CHAR(64),
    lease CHAR(36),
    expires DOUBLE,
    FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
);

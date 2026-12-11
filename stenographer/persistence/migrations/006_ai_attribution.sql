CREATE TABLE IF NOT EXISTS ai_attribution (
    id CHAR(36) PRIMARY KEY,
    job_id CHAR(36) NOT NULL,
    signature CHAR(64) NOT NULL UNIQUE,
    session_id CHAR(36) NOT NULL,
    run_id VARCHAR(512) NOT NULL,
    payload LONGTEXT NOT NULL,
    status VARCHAR(12) NOT NULL CHECK (status IN ('pending','accepted','rejected')),
    decided_by VARCHAR(120),
    decided_at VARCHAR(40),
    FOREIGN KEY (job_id) REFERENCES ai_jobs(id)
);

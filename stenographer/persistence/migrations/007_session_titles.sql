CREATE TABLE IF NOT EXISTS session_titles (
    session_id CHAR(36) PRIMARY KEY,
    title VARCHAR(160) NOT NULL,
    FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS job_titles (
    job_id CHAR(36) PRIMARY KEY,
    title VARCHAR(160) NOT NULL,
    FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS campaign_reviews (
    session_id CHAR(36) NOT NULL,
    run_id VARCHAR(512) NOT NULL,
    session_number INT NOT NULL,
    proposal LONGTEXT NOT NULL,
    decisions LONGTEXT,
    reviewed_by VARCHAR(64),
    reviewed_at VARCHAR(40),
    PRIMARY KEY (session_id, run_id),
    INDEX campaign_review_order (session_number, session_id),
    FOREIGN KEY (session_id) REFERENCES sessions(id)
)

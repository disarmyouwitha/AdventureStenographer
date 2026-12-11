CREATE TABLE IF NOT EXISTS campaign_members (
    campaign_id CHAR(36) NOT NULL,
    username VARCHAR(64) NOT NULL,
    role VARCHAR(12) NOT NULL CHECK (role IN ('admin', 'dm', 'member')),
    active INTEGER NOT NULL CHECK (active IN (0, 1)),
    changed_at VARCHAR(40) NOT NULL,
    PRIMARY KEY (campaign_id, username)
);

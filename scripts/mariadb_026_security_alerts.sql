-- mariadb_026_security_alerts.sql
-- MariaDB 10.4+ equivalent of supabase/migrations/026_security_alerts.sql for iloilo_public_library_db.
-- Safe to run if earlier draft tables exist: drops & recreates or creates clean schema matching backend APIs.
-- NOTE: If you already ran the earlier draft without data you need to keep, run the DROP statements first,
-- or run directly on a fresh database.

CREATE TABLE IF NOT EXISTS security_alerts (
    id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    severity         VARCHAR(16)     NOT NULL,
    alert_type       VARCHAR(32)     NOT NULL,
    source_ip        VARCHAR(45)     NOT NULL,
    endpoint         VARCHAR(255)    NULL,
    method           VARCHAR(16)     NULL,
    user_agent       VARCHAR(255)    NULL,
    user_id          BIGINT          NULL,
    details          TEXT            NULL,
    payload_hash     VARCHAR(64)     NULL,
    occurrence_count INT             NOT NULL DEFAULT 1,
    status           VARCHAR(20)     NOT NULL DEFAULT 'new',
    notified         VARCHAR(16)     NOT NULL DEFAULT 'pending',
    created_at       TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_seen_at     TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP,
    reviewed_by      BIGINT          NULL,
    reviewed_at      TIMESTAMP       NULL DEFAULT NULL,
    resolution_note  TEXT            NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE INDEX idx_security_alerts_status     ON security_alerts (status);
CREATE INDEX idx_security_alerts_severity   ON security_alerts (severity);
CREATE INDEX idx_security_alerts_alert_type ON security_alerts (alert_type);
CREATE INDEX idx_security_alerts_source_ip  ON security_alerts (source_ip);
CREATE INDEX idx_security_alerts_created_at ON security_alerts (created_at DESC);
CREATE INDEX idx_security_alerts_dedupe     ON security_alerts (source_ip, alert_type, endpoint, last_seen_at DESC);

CREATE TABLE IF NOT EXISTS blocked_ips (
    ip          VARCHAR(45)  PRIMARY KEY,
    reason      VARCHAR(255) NULL,
    blocked_by  BIGINT       NULL,
    created_at  TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at  TIMESTAMP    NULL DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE INDEX idx_blocked_ips_expires_at ON blocked_ips (expires_at);

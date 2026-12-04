-- 026_security_alerts.sql
-- Security Alerts & Blocked IPs tables for threat detection, deduplication, triage, and IP blocking.
-- Run this migration in Supabase SQL Editor (PostgreSQL).

CREATE TABLE IF NOT EXISTS security_alerts (
    id               BIGSERIAL PRIMARY KEY,
    severity         VARCHAR(16)  NOT NULL CHECK (severity IN ('low', 'medium', 'high', 'critical')),
    alert_type       VARCHAR(32)  NOT NULL CHECK (alert_type IN ('brute_force', 'sql_injection', 'xss', 'ddos', 'other')),
    source_ip        VARCHAR(45)  NOT NULL,
    endpoint         VARCHAR(255) NULL,
    method           VARCHAR(16)  NULL,
    user_agent       VARCHAR(255) NULL,
    user_id          BIGINT       NULL REFERENCES users(id) ON DELETE SET NULL,
    details          TEXT         NULL,
    payload_hash     VARCHAR(64)  NULL,
    occurrence_count INTEGER      NOT NULL DEFAULT 1,
    status           VARCHAR(20)  NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'reviewed', 'resolved', 'false_positive')),
    notified         VARCHAR(16)  NOT NULL DEFAULT 'pending' CHECK (notified IN ('pending', 'sent', 'failed')),
    created_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    last_seen_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    reviewed_by      BIGINT       NULL REFERENCES users(id) ON DELETE SET NULL,
    reviewed_at      TIMESTAMPTZ  NULL,
    resolution_note  TEXT         NULL
);

CREATE INDEX IF NOT EXISTS idx_security_alerts_status
    ON security_alerts (status);

CREATE INDEX IF NOT EXISTS idx_security_alerts_severity
    ON security_alerts (severity);

CREATE INDEX IF NOT EXISTS idx_security_alerts_alert_type
    ON security_alerts (alert_type);

CREATE INDEX IF NOT EXISTS idx_security_alerts_source_ip
    ON security_alerts (source_ip);

CREATE INDEX IF NOT EXISTS idx_security_alerts_created_at
    ON security_alerts (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_security_alerts_dedupe
    ON security_alerts (source_ip, alert_type, endpoint, last_seen_at DESC);

CREATE TABLE IF NOT EXISTS blocked_ips (
    ip          VARCHAR(45)  PRIMARY KEY,
    reason      VARCHAR(255) NULL,
    blocked_by  BIGINT       NULL REFERENCES users(id) ON DELETE SET NULL,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    expires_at  TIMESTAMPTZ  NULL
);

CREATE INDEX IF NOT EXISTS idx_blocked_ips_expires_at
    ON blocked_ips (expires_at);

-- Enable Row Level Security (service_role bypasses RLS; lock down direct anon/authenticated access)
ALTER TABLE security_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE blocked_ips ENABLE ROW LEVEL SECURITY;

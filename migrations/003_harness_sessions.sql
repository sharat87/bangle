-- What a harness says about itself, shown on its client page
-- (client_sessions.go).
--
-- registration is the RFC 7591 request body exactly as sent, JSON. It is
-- NULL for registrations made before this migration.
ALTER TABLE harness_clients ADD COLUMN registration text;

-- One row per MCP session a grant opened. initialize is the client's
-- initialize params (clientInfo, capabilities, protocolVersion), JSON.
-- roots is the JSON array the client last answered roots/list with, and
-- roots_error why asking failed; both are NULL when the client doesn't
-- offer roots, or hasn't answered yet.
CREATE TABLE harness_sessions (
    id integer PRIMARY KEY,
    grant_id integer NOT NULL REFERENCES harness_grants (id) ON DELETE CASCADE,
    session_id text NOT NULL UNIQUE,
    user_agent text NOT NULL,
    initialize text NOT NULL,
    roots text,
    roots_error text,
    created_at text NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at text NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX harness_sessions_grant ON harness_sessions (grant_id, created_at);

CREATE TRIGGER harness_sessions_updated_at AFTER UPDATE ON harness_sessions
FOR EACH ROW WHEN NEW.updated_at = OLD.updated_at
BEGIN
    UPDATE harness_sessions SET updated_at = CURRENT_TIMESTAMP WHERE id = NEW.id;
END;

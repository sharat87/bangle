package server

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// What a harness says about itself, for its client page (/clients/<id>):
//
//   - Its registration: the RFC 7591 body as sent (harness_oauth.go keeps
//     it). Claude Code names itself "Claude Code (<entry name>)" there.
//   - Each MCP session its grant opens: the initialize params (clientInfo,
//     capabilities, protocol version) and the User-Agent, recorded when the
//     initialize arrives.
//   - The session's roots: if the client offers roots, Bangle asks for them
//     (roots/list) during the session's first tools/list, and again whenever
//     the client says they changed. They're usually its working directory,
//     the one thing nothing else tells Bangle.
//
// Why during a tools/list: a server's request goes out on the stream of the
// client request whose context it carries, else on the client's standalone
// stream. Asked right after initialized, Claude Code hadn't opened that yet
// ("stream not connected or already closed"). Every harness lists tools
// right after connecting, and that request waits on the members' lists
// anyway, so the roots ride along on it for free.
//
// Sessions go after 90 days, like the audit.

const sessionRetention = 90 * 24 * time.Hour

// rootsTimeout bounds a roots/list. It's short because the go-sdk's
// session Close waits for outgoing requests: a client that ends its session
// without answering (or never opens the standalone stream the request goes
// out on) holds its own DELETE until this runs out. One that answers does
// so in milliseconds.
const rootsTimeout = 5 * time.Second

// recordSession stores a session's initialize. It runs before the
// initialize is answered, so a session never runs unrecorded.
func (s *Server) recordSession(ctx context.Context, req mcp.Request) error {
	grant, ok := grantOf(req.GetExtra())
	if !ok {
		return errors.New("bangle: an initialize with no grant attached")
	}
	params, err := initializeJSON(req.GetParams().(*mcp.InitializeParams))
	if err != nil {
		return err
	}
	userAgent := req.GetExtra().Header.Get("User-Agent") // a nil Header gets ""
	if _, err := s.db.ExecContext(ctx, `
		INSERT INTO harness_sessions (grant_id, session_id, user_agent, initialize) VALUES (?, ?, ?, ?)`,
		grant.ID, req.GetSession().ID(), userAgent, string(params)); err != nil {
		return fmt.Errorf("recording the session: %w", err)
	}
	cutoff := time.Now().Add(-sessionRetention).UTC().Format(time.DateTime)
	if _, err := s.db.ExecContext(ctx, `DELETE FROM harness_sessions WHERE created_at < ?`, cutoff); err != nil {
		return fmt.Errorf("pruning sessions: %w", err)
	}
	return nil
}

func offersRoots(session *mcp.ServerSession) bool {
	p := session.InitializeParams()
	return p != nil && p.Capabilities != nil && p.Capabilities.RootsV2 != nil
}

// rootsUnasked says whether a session offers roots and hasn't been asked.
func (s *Server) rootsUnasked(ctx context.Context, session *mcp.ServerSession) (bool, error) {
	if !offersRoots(session) {
		return false, nil
	}
	var unasked bool
	err := s.db.QueryRowContext(ctx, `
		SELECT roots IS NULL AND roots_error IS NULL FROM harness_sessions WHERE session_id = ?`,
		session.ID()).Scan(&unasked)
	return unasked, err
}

// askRoots asks a session for its roots and stores the answer, or why
// there is none. ctx decides the stream the request goes out on (see
// above). A failure to store is logged: the caller's request (a tools/list)
// shouldn't fail over it.
func (s *Server) askRoots(ctx context.Context, session *mcp.ServerSession) {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), rootsTimeout)
	defer cancel()
	var roots, rootsErr sql.NullString
	res, err := session.ListRoots(ctx, nil)
	if err == nil {
		var b []byte
		b, err = json.Marshal(res.Roots)
		roots = sql.NullString{String: string(b), Valid: err == nil}
	}
	if err != nil {
		rootsErr = sql.NullString{String: err.Error(), Valid: true}
	}
	if _, err := s.db.ExecContext(ctx, `UPDATE harness_sessions SET roots = ?, roots_error = ? WHERE session_id = ?`,
		roots, rootsErr, session.ID()); err != nil {
		log.Printf("session %s: roots were listed but not recorded: %v", session.ID(), err)
	}
}

// handleClient serves GET /api/clients/{id}: one grant, its client's
// registration, and its latest sessions.
func (s *Server) handleClient(w http.ResponseWriter, r *http.Request, id int64) {
	type sessionJSON struct {
		ID         int64           `json:"id"`
		CreatedAt  string          `json:"created_at"`
		UserAgent  string          `json:"user_agent"`
		Initialize json.RawMessage `json:"initialize"`
		Roots      json.RawMessage `json:"roots"`
		RootsError *string         `json:"roots_error"`
	}
	var out struct {
		ID           int64           `json:"id"`
		ClientName   string          `json:"client_name"`
		Group        string          `json:"group"`
		CreatedAt    string          `json:"created_at"`
		LastUsedAt   *string         `json:"last_used_at"`
		RedirectURIs json.RawMessage `json:"redirect_uris"`
		Registration json.RawMessage `json:"registration"`
		Sessions     []sessionJSON   `json:"sessions"`
	}
	var last, registration sql.NullString
	var uris string
	err := s.db.QueryRowContext(r.Context(), `
		SELECT g.id, c.name, gr.name, g.created_at, g.last_used_at, c.redirect_uris, c.registration
		FROM harness_grants g JOIN harness_clients c ON c.id = g.client_id JOIN groups gr ON gr.id = g.group_id
		WHERE g.id = ?`, id).
		Scan(&out.ID, &out.ClientName, &out.Group, &out.CreatedAt, &last, &uris, &registration)
	if errors.Is(err, sql.ErrNoRows) {
		writeJSONError(w, http.StatusNotFound, "no such client grant")
		return
	}
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if last.Valid {
		out.LastUsedAt = &last.String
	}
	out.RedirectURIs = json.RawMessage(uris)
	out.Registration = rawOrNull(registration)

	rows, err := s.db.QueryContext(r.Context(), `
		SELECT id, created_at, user_agent, initialize, roots, roots_error
		FROM harness_sessions WHERE grant_id = ? ORDER BY id DESC LIMIT 50`, id)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	defer rows.Close()
	out.Sessions = []sessionJSON{}
	for rows.Next() {
		var se sessionJSON
		var initialize string
		var roots, rootsErr sql.NullString
		if err := rows.Scan(&se.ID, &se.CreatedAt, &se.UserAgent, &initialize, &roots, &rootsErr); err != nil {
			writeJSONError(w, http.StatusInternalServerError, err.Error())
			return
		}
		se.Initialize = json.RawMessage(initialize)
		se.Roots = rawOrNull(roots)
		if rootsErr.Valid {
			se.RootsError = &rootsErr.String
		}
		out.Sessions = append(out.Sessions, se)
	}
	if err := rows.Err(); err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, out)
}

// initializeJSON is the initialize params as JSON. The go-sdk writes
// capabilities.roots as {} whether or not the client offered roots (its
// deprecated non-pointer Roots field); RootsV2 says which, so roots is
// rewritten from it.
func initializeJSON(p *mcp.InitializeParams) ([]byte, error) {
	b, err := json.Marshal(p)
	if err != nil || p.Capabilities == nil {
		return b, err
	}
	var params map[string]json.RawMessage
	if err := json.Unmarshal(b, &params); err != nil {
		return nil, err
	}
	var caps map[string]json.RawMessage
	if err := json.Unmarshal(params["capabilities"], &caps); err != nil {
		return nil, err
	}
	delete(caps, "roots")
	if p.Capabilities.RootsV2 != nil {
		if caps["roots"], err = json.Marshal(p.Capabilities.RootsV2); err != nil {
			return nil, err
		}
	}
	if params["capabilities"], err = json.Marshal(caps); err != nil {
		return nil, err
	}
	return json.Marshal(params)
}

func rawOrNull(s sql.NullString) json.RawMessage {
	if !s.Valid {
		return json.RawMessage("null")
	}
	return json.RawMessage(s.String)
}

import { Ban, Check, History, X } from "lucide-preact"
import { useState } from "preact/hooks"
import { api, useFetched } from "./api"
import { groupPath, iconSize, Time } from "./common"
import { Capabilities } from "./clientcaps"
import { JSONView } from "./json"

export function clientPath(id) {
	return `/clients/${id}`
}

// ---- /clients
//
// Every approval a harness got on the consent page (harness_oauth.go's
// grants): which client, for which group, when, and when it was last used.
// A row opens the client's page.

export function ClientsPage() {
	const [clients, reload] = useFetched("/api/clients")
	return (
		<>
			<h1>Connected Clients</h1>
			<p class="muted">
				Coding agents you approved on the consent page. Each one can use one group. Revoking cuts it off at
				once; it can ask again.
			</p>
			{clients.state === "loading" ? (
				<p class="muted">Loading…</p>
			) : clients.state === "failed" ? (
				<p class="error">Failed to load clients: {clients.error}</p>
			) : clients.data.length === 0 ? (
				<p class="muted">
					No clients yet. A group's page says how to <a href="/groups">connect one</a>.
				</p>
			) : (
				<table>
					<thead>
						<tr>
							<th>Client</th>
							<th>Group</th>
							<th>Approved</th>
							<th>Last used</th>
							<th />
						</tr>
					</thead>
					<tbody>
						{clients.data.map((c) => (
							<tr key={c.id} class="linked">
								<td>
									<a class="row-link" href={clientPath(c.id)}>
										{c.client_name}
									</a>
								</td>
								<td>
									<a href={groupPath(c.group)}>{c.group}</a>
								</td>
								<td>
									<Time value={c.created_at} />
								</td>
								<td>
									<Time value={c.last_used_at} />
								</td>
								<td class="row-actions">
									<RevokeButton client={c} onRevoke={reload} />
								</td>
							</tr>
						))}
					</tbody>
				</table>
			)}
		</>
	)
}

// ---- /clients/<id>
//
// One grant and everything its client said about itself
// (internal/server/client_sessions.go): its registration, and per MCP
// session its initialize, User-Agent and roots; and its capabilities, with
// a button per request it can answer (clientcaps.jsx).

export function ClientPage({ id }) {
	const [client, reload] = useFetched(`/api/clients/${encodeURIComponent(id)}`)
	if (client.state === "loading") return <p class="muted">Loading…</p>
	if (client.state === "failed")
		return (
			<>
				<h1>Client {id}</h1>
				<p class="error">{client.error}</p>
			</>
		)
	const c = client.data
	const latest = c.sessions[0]
	return (
		<>
			<h1>{c.client_name}</h1>
			<p class="muted title-sub">
				Group <a href={groupPath(c.group)}>{c.group}</a>, approved <Time value={c.created_at} />, last used{" "}
				<Time value={c.last_used_at} />
			</p>
			<div class="row under-title">
				<a class="button quiet" href={`/calls?client=${encodeURIComponent(c.client_name)}`}>
					<History size={iconSize} /> Call history
				</a>
				<RevokeButton client={c} onRevoke={() => location.assign("/clients")} label="Revoke" />
			</div>

			<h2>Capabilities</h2>
			<Capabilities client={c} onChange={reload} />

			<h2>Sessions</h2>
			<p class="muted">
				Each time the agent connects, newest first, as it described itself. Roots are what it says it's
				working in, usually its project folder; Bangle asks for them when the agent offers them. Kept for 90
				days.
			</p>
			{c.sessions.length === 0 ? (
				<p class="muted">No sessions recorded yet. They are recorded from the next time the agent connects.</p>
			) : (
				<table>
					<thead>
						<tr>
							<th>Started</th>
							<th>Client</th>
							<th>Roots</th>
							<th>User-Agent</th>
						</tr>
					</thead>
					<tbody>
						{c.sessions.map((se) => (
							<tr key={se.id}>
								<td>
									<Time value={se.created_at} />
									{se.live && <span class="ok"> · open</span>}
								</td>
								<td>
									<ClientInfo info={se.initialize.clientInfo} />
								</td>
								<td>
									<Roots session={se} />
								</td>
								<td>{se.user_agent ? <code>{se.user_agent}</code> : <span class="muted">none</span>}</td>
							</tr>
						))}
					</tbody>
				</table>
			)}
			{latest && (
				<details>
					<summary>The latest session's initialize request</summary>
					<JSONView value={latest.initialize} />
				</details>
			)}

			<h2>Registration</h2>
			<p class="muted">
				What the agent sent when it registered (OAuth dynamic client registration). Its browser came back to{" "}
				{c.redirect_uris.map((u, i) => (
					<span key={u}>
						{i > 0 && ", "}
						<code>{u}</code>
					</span>
				))}
				.
			</p>
			{c.registration === null ? (
				<p class="muted">Not recorded: this client registered before Bangle kept registrations.</p>
			) : (
				<JSONView value={c.registration} />
			)}
		</>
	)
}

function ClientInfo({ info }) {
	if (!info) return <span class="muted">not given</span>
	return (
		<>
			{info.title || info.name} <span class="muted">{info.version}</span>
		</>
	)
}

// Roots says what the session's roots are, or why there are none: the
// client doesn't offer them, hasn't answered yet, or answering failed.
function Roots({ session }) {
	if (session.roots_error) return <span class="error">{session.roots_error}</span>
	if (session.roots === null)
		return <span class="muted">{session.initialize.capabilities?.roots ? "not answered" : "not offered"}</span>
	if (session.roots.length === 0) return <span class="muted">none</span>
	return session.roots.map((r) => (
		<div key={r.uri} title={r.name || undefined}>
			<code>{rootPath(r.uri)}</code>
		</div>
	))
}

// rootPath shows a file:// root as the path it names.
function rootPath(uri) {
	return uri.startsWith("file://") ? uri.slice("file://".length) : uri
}

function RevokeButton({ client, onRevoke, label }) {
	const [error, setError] = useState(null)
	async function revoke() {
		if (!confirm(`Revoke ${client.client_name}'s access to ${client.group}?`)) return
		setError(null)
		try {
			await api(`/api/clients/${client.id}`, { method: "DELETE" })
			onRevoke()
		} catch (err) {
			setError(err.message)
		}
	}
	return (
		<>
			<button type="button" class="danger" title="Revoke" aria-label="Revoke" onClick={revoke}>
				<Ban size={iconSize} />
				{label && ` ${label}`}
			</button>
			{error && <span class="error">{error}</span>}
		</>
	)
}

// ---- /consent/<id>
//
// Where /oauth/authorize sends the browser. Approve and Deny are one form
// post to /oauth/consent, which redirects back to the harness.

export function ConsentPage({ id }) {
	const [consent] = useFetched(`/api/consent/${encodeURIComponent(id)}`)
	if (consent.state === "loading") return <p class="muted">Loading…</p>
	if (consent.state === "failed")
		return (
			<>
				<h1>Allow access?</h1>
				<p class="error">{consent.error}</p>
			</>
		)
	const c = consent.data
	return (
		<>
			<h1>Allow access?</h1>
			<p>
				<strong>{c.client_name}</strong> wants to use the MCP servers in group{" "}
				<a href={groupPath(c.group)}>{c.group}</a>, with your logins.
			</p>
			<p class="muted">
				Its endpoint is <code>{c.endpoint}</code>. After you choose, the browser goes back to{" "}
				<code>{c.redirect_host}</code>. Only approve a login you just started from a coding agent.
			</p>
			<form method="post" action="/oauth/consent" class="row">
				<input type="hidden" name="id" value={c.id} />
				<button type="submit" name="decision" value="approve">
					<Check size={iconSize} /> Approve
				</button>
				<button type="submit" name="decision" value="deny" class="quiet">
					<X size={iconSize} /> Deny
				</button>
			</form>
		</>
	)
}

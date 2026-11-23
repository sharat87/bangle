import { Activity, FolderTree, MessageSquare, Sparkles } from "lucide-preact"
import { useState } from "preact/hooks"
import { api } from "./api"
import { duration } from "./calls"
import { iconSize, Time } from "./common"
import { JSONView } from "./json"

// A client's capabilities, on its page, with a button for each request a
// client can answer: ping (every client), roots/list, elicitation and
// sampling (when offered). Requests go to the newest open session, through
// POST /api/clients/<id>/sessions/<session>/<request>
// (internal/server/client_sessions.go). Capabilities Bangle has no request
// for are shown as they came.

const known = ["roots", "elicitation", "sampling"]

export function Capabilities({ client, onChange }) {
	const latest = client.sessions[0]
	if (!latest)
		return <p class="muted">Not known yet: they're recorded from the next time the agent connects.</p>
	const caps = latest.initialize.capabilities ?? {}
	const open = client.sessions.find((se) => se.live)
	const path = open && `/api/clients/${client.id}/sessions/${open.id}`
	const others = Object.keys(caps).filter((k) => !known.includes(k))
	return (
		<>
			<p class="muted">
				What the agent's latest session (<Time value={latest.created_at} />) says it can do.{" "}
				{open ? (
					<>
						The buttons ask its open session (started <Time value={open.created_at} />
						), the way an MCP server would. These requests aren't in the call history.
					</>
				) : (
					"No session is open, so nothing can be asked: the agent connects again when it next uses Bangle."
				)}
			</p>

			<h3>Ping</h3>
			<p class="muted">Every client answers it.</p>
			<Request path={path} request="ping" icon={Activity} label="Ping" />

			<h3>Roots</h3>
			{caps.roots ? (
				<>
					<p class="muted">
						The folders it's working in.{" "}
						{caps.roots.listChanged
							? "It says when they change, and Bangle asks again."
							: "It doesn't say when they change."}
					</p>
					<Request path={path} request="roots" icon={FolderTree} label="List roots" onDone={onChange} />
				</>
			) : (
				<p class="muted">Not offered.</p>
			)}

			<h3>Elicitation</h3>
			{caps.elicitation ? <Elicit path={path} caps={caps.elicitation} /> : <p class="muted">Not offered.</p>}

			<h3>Sampling</h3>
			{caps.sampling ? <Sample path={path} /> : <p class="muted">Not offered.</p>}

			{others.map((k) => (
				<div key={k}>
					<h3>
						<code>{k}</code>
					</h3>
					<p class="muted">Bangle has no request for this.</p>
					<JSONView value={caps[k]} />
				</div>
			))}
		</>
	)
}

// useRequest sends one request to the session, and keeps its answer.
function useRequest(path, request, onDone) {
	const [busy, setBusy] = useState(false)
	const [answer, setAnswer] = useState(null)
	async function send(params) {
		setBusy(true)
		setAnswer(null)
		try {
			const data = await api(`${path}/${request}`, { method: "POST", body: JSON.stringify(params) })
			setAnswer({ state: "loaded", data })
			onDone?.()
		} catch (err) {
			setAnswer({ state: "failed", error: err.message })
		} finally {
			setBusy(false)
		}
	}
	return [busy, answer, send]
}

function Request({ path, request, icon: Icon, label, onDone }) {
	const [busy, answer, send] = useRequest(path, request, onDone)
	return (
		<>
			<button type="button" class="quiet" disabled={!path || busy} onClick={() => send({})}>
				<Icon size={iconSize} /> {busy ? "Asking…" : label}
			</button>
			<Answer answer={answer} />
		</>
	)
}

function Answer({ answer }) {
	if (!answer) return null
	if (answer.state === "failed") return <p class="error">{answer.error}</p>
	return (
		<>
			<p class="muted">Answered in {duration(answer.data.duration_ms)}:</p>
			<JSONView value={answer.data.result} />
		</>
	)
}

const defaultSchema = JSON.stringify(
	{ type: "object", properties: { answer: { type: "string", description: "Your answer" } }, required: ["answer"] },
	null,
	2,
)

// Elicit asks the person at the agent a question: a form (fields from a
// JSON schema) or a URL to open. A client offering neither mode explicitly
// takes forms.
function Elicit({ path, caps }) {
	const modes = caps.form || !caps.url ? (caps.url ? ["form", "url"] : ["form"]) : ["url"]
	const [mode, setMode] = useState(modes[0])
	const [message, setMessage] = useState("A question from Bangle: does this reach you?")
	const [schema, setSchema] = useState(defaultSchema)
	const [url, setURL] = useState("https://example.com/")
	const [problem, setProblem] = useState(null)
	const [busy, answer, send] = useRequest(path, "elicit")
	function submit(e) {
		e.preventDefault()
		if (mode === "url") return send({ mode, message, url })
		let requestedSchema
		try {
			requestedSchema = JSON.parse(schema)
		} catch (err) {
			setProblem(`The schema isn't JSON: ${err.message}`)
			return
		}
		setProblem(null)
		send({ mode, message, requestedSchema })
	}
	return (
		<>
			<p class="muted">
				Asks you a question in the agent ({modes.join(" or ")} mode). It waits until you answer there.
			</p>
			<form class="stack" onSubmit={submit}>
				{modes.length > 1 && (
					<fieldset class="row options" aria-label="Mode">
						{modes.map((m) => (
							<label class="inline" key={m}>
								<input type="radio" checked={mode === m} onChange={() => setMode(m)} /> {m === "form" ? "Form" : "URL"}
							</label>
						))}
					</fieldset>
				)}
				<label>
					Message
					<input type="text" required value={message} onInput={(e) => setMessage(e.currentTarget.value)} />
				</label>
				{mode === "form" ? (
					<label>
						Requested schema
						<textarea rows={8} value={schema} onInput={(e) => setSchema(e.currentTarget.value)} />
					</label>
				) : (
					<label>
						URL
						<input type="url" required value={url} onInput={(e) => setURL(e.currentTarget.value)} />
					</label>
				)}
				<div class="row">
					<button type="submit" disabled={!path || busy}>
						<MessageSquare size={iconSize} /> {busy ? "Waiting for an answer…" : "Ask"}
					</button>
					{problem && <span class="error">{problem}</span>}
				</div>
			</form>
			<Answer answer={answer} />
		</>
	)
}

// Sample asks the agent's model for a completion.
function Sample({ path }) {
	const [prompt, setPrompt] = useState("Say hello in five words.")
	const [maxTokens, setMaxTokens] = useState("100")
	const [busy, answer, send] = useRequest(path, "sample")
	function submit(e) {
		e.preventDefault()
		send({ maxTokens: Number(maxTokens), messages: [{ role: "user", content: { type: "text", text: prompt } }] })
	}
	return (
		<>
			<p class="muted">Asks the agent's model for a reply. The agent may ask you to approve it first.</p>
			<form class="stack" onSubmit={submit}>
				<label>
					Prompt
					<textarea rows={3} required value={prompt} onInput={(e) => setPrompt(e.currentTarget.value)} />
				</label>
				<label>
					Max tokens
					<input type="number" min="1" step="1" required value={maxTokens} onInput={(e) => setMaxTokens(e.currentTarget.value)} />
				</label>
				<div class="row">
					<button type="submit" disabled={!path || busy}>
						<Sparkles size={iconSize} /> {busy ? "Waiting for a reply…" : "Sample"}
					</button>
				</div>
			</form>
			<Answer answer={answer} />
		</>
	)
}

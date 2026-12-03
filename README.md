<!-- The logo is centred on the capitals by align="top" at the h1's line height
     (GitHub's is 1.25 × 32px = 40px): middle and absmiddle sit it low. -->
<h1><img src="frontend/favicon.svg" alt="" width="40" height="40" align="top"> Bangle</h1>

A local MCP gateway for one person's machine.

1. Connect all MCP servers you care to use, inside Bangle.
2. Create one/more groups with different sets of those connected servers.
3. Each group gets an "MCP Server URL" of their own.
4. Add such a group-URL to your local coding agent, to give it access to those MCP connections present in that group.

That's about it.

Still reading? Then we've also got:

- Call History: every tool call, with its arguments and result, is recorded and browsable in the web UI.
- List of Connected Clients.
- List of tools in each connected server, with a little form UI to "call" them and see the result.

And that's really all there is.

## Trust model: read this first

Bangle holds the OAuth tokens for your real accounts, and **its web UI and API have no login.** What
keeps them yours:

- It listens on loopback only and refuses to start on anything else.
- It refuses foreign `Host` headers (DNS rebinding) and cross-origin writes, so a web page in your
  browser can't drive it.
- Agents reach a group's endpoint only with a token you approved for that group in the browser.

What that doesn't cover: **any process on the machine can use the UI's API**, and with it every login
Bangle holds. That includes software running as you, and other users' processes on a shared
machine. Only run Bangle on a machine that's yours alone, and don't expose its port: no tunnels, and
in Docker, publish it on `127.0.0.1` only.

## Running it

Docker needs nothing else. Building from source needs Go (the version in `go.mod`), Node, pnpm and,
for `make`, tmux.

**With Docker,** from the one published image, `latest`, built from every commit to main:

```sh
docker run -d --name bangle -p 127.0.0.1:7060:7060 \
  -e SECRETS_KEY="$(openssl rand -base64 32)" -v bangle-data:/data \
  ghcr.io/sharat87/bangle
```

Keep that `SECRETS_KEY`: the container needs the same one every time it starts. The `127.0.0.1:` in `-p`
is what keeps Bangle off your network. Add `-e BASE_URL=…` if you reach it through a proxy.

**From source,** in tmux:

```sh
cp .env.example .env               # then set SECRETS_KEY
make                               # builds the UI, (re)starts Bangle in tmux
open http://127.0.0.1:7060
```

`make` runs it in a window of the `daemons` tmux server (`tmux -L daemons attach`) and logs to
`.logs/server.log`. Run it again to restart.

| Command | What it does |
| --- | --- |
| `make` | Format, build the frontend, (re)start Bangle in tmux |
| `make build-frontend` | Rebuild the UI; it's served live from disk, so just reload |
| `make dev-server` | A throwaway instance on `127.0.0.1:7061` with its own DB, for trying changes |
| `make test` | gofmt check, vet, frontend build, `go test ./...` |
| `make build` | `bin/bangle`, one binary with the frontend embedded, to run however you keep things running |

### Settings

All settings are environment variables; `.env.example` describes each one.

| Variable | |
| --- | --- |
| `DB_PATH` | The SQLite file. Everything Bangle knows is in it. |
| `BASE_URL` | What you open in the browser, e.g. `http://127.0.0.1:7060`. Upstream OAuth redirects come back to `BASE_URL/oauth/upstream/callback`. If a provider insists on https, put a local TLS proxy such as Caddy in front and use its origin. |
| `SECRETS_KEY` | Seals tokens and keys in the DB. Losing it means logging in to every server again. |

## License

MIT

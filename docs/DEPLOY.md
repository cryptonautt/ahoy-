# AHOY server deployment

Use Node 22 and `npm ci`, then `npm start` (builds the client and starts the
server). Production HTTP and WebSocket traffic share port 8787. `/health` returns
JSON, `/ws` accepts production WebSockets, and `/` also accepts upgrades for Vite
development. Vite itself continues to run separately on port 5173. Unknown app
routes fall back to index.html; missing assets return 404. Hashed assets cache
for one year; HTML is revalidated. Run one server instance per data directory.

| Variable | Default | Purpose |
|---|---|---|
| PORT | 8787 | HTTP and WebSocket listener |
| AHOY_DATA_DIR | repository `.data` | Durable state directory; alternate ports get isolated subdirectories unless explicitly set |
| AHOY_PERSIST | enabled | `0` disables all persistence for tests |
| AHOY_ALLOWED_ORIGINS | unset | Comma-separated browser origins; when set, missing/other origins are rejected. An entry may use `*` in the host for one DNS label (letters, digits, hyphens), e.g. `https://ahoy-*-team.vercel.app` for every preview deployment |
| AHOY_TRUST_PROXY | `0` | `1` trusts the first X-Forwarded-For value; enable ONLY behind a trusted proxy which overwrites the header and blocks direct access |
| AHOY_WAR_SECONDS | 21 days | Positive duration override for test wars; do not use a short value in production |

TLS is terminated by a reverse proxy. For example, Caddy:

```caddyfile
ahoy.example.com {
    reverse_proxy 127.0.0.1:8787 {
        header_up X-Forwarded-For {remote_host}
    }
}
```

Set `AHOY_ALLOWED_ORIGINS=https://ahoy.example.com` and `AHOY_TRUST_PROXY=1`,
firewall the application port from public traffic, and allow Caddy to manage
HTTPS. The browser chooses `wss://ahoy.example.com/ws`. Caddy forwards WebSocket
upgrades automatically. Without trusted proxy mode, all proxied users share the
proxy IP's connection limit (8). Total concurrent connections are capped at 200.
Heartbeat pings run every 30 seconds; nonresponsive sockets are terminated on
the following interval. An ungreeted socket expires after 15 seconds. Text
frames retain the 16 KiB limit and per-connection message rate limiting.

Build/run Docker:

```sh
docker build -t ahoy .
docker run --init --name ahoy -p 127.0.0.1:8787:8787 -v ahoy-data:/app/.data ahoy
```

The image uses Node 22, builds the client in a separate stage, and runs as the
node user. It deliberately retains root dev dependencies because `tsx` is a
runtime dependency of the current source-based entrypoint. A bind-mounted data
directory must be writable by UID 1000. Stop with SIGTERM and allow at least five
seconds to checkpoint. Back up the entire data volume while the server is stopped.

## State and account behavior

`checkpoint.json` atomically saves profiles, tokens, war metadata, player ships,
crew membership, pending voyage results and (when exposed by the gameplay lane)
the public `world.swimmers` map. It is authoritative over the legacy
`profiles.json` export. Checkpoints run every 10 seconds, at shutdown and war end.
A crash can lose at most the interval since the latest checkpoint. A corrupt
checkpoint fails startup instead of falling back to older loot. Keep backups.

Ship state must remain JSON-serializable. NPC ships, merchants, wrecks, temporary
zones and projectiles regenerate on restart. Surviving player ships resume
stopped, with a fresh 60-second captain reconnect grace period; offline time
does not simulate hunger/flooding. Reconnecting crew receive `voyage_start` and
fresh snapshots. Swimmer persistence depends on Agent G's plain-data swimmer map (held movement/action intents are cleared on restore).

`accounts.json` stores only username/profile mapping, random salt and scrypt hash;
passwords are never saved or logged. Usernames are case-insensitive and unique.
Both connection and source-IP authentication limits allow five attempts per
minute with refill; at most four password hashes run simultaneously. Login and
registration are lobby-only. Logging in from another device takes over the
profile's active session and closes the older socket (one active controller).
Tokens remain bearer credentials; protect the data directory and use HTTPS.

## War reset and wire behavior

At war end, surviving player ships receive full extraction-equivalent settlement,
including carried swimmer loot, before gold-to-shard conversion. Ships leave the
world; everyone returns to the lobby. XP, skills and seasonal holdings reset;
identity, account, tutorial status and Sea Shards persist. Fractional extraction
pool contributions accumulate until a whole coin is available; no player gold
is deducted. Faction prize allocations are recorded in history, not credited
again to each player. History retains the last ten wars. After downtime the old
war settles once and the next war starts with a full duration.

Snapshots originate solely from `World.publicView()` and `World.youState()`.
Interest radius is 650m around the viewer's ship or swimmer. Own ship remains
included; private state is sent only to its player. Static lists resend on
structural changes or at least every two seconds (countdown-only changes wait
for that refresh). Coordinates use centimeters, heading four decimals and
flood/severity three decimals on the wire; simulation precision is unchanged.

The local load harness spreads bots over loopback source addresses in groups of
eight to exercise the real per-IP cap without disabling it. Application payload
bandwidth excludes TCP/WebSocket framing. Use `npm run loadtest -- 10 20`.

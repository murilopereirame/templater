# Templater

Fill an HTML template with data and get it back as an image or PDF.
NestJS + TypeScript, Postgres, Redis and S3-compatible storage, deployed on
Docker Swarm.

> Status: all four planned steps are in: auth, templates and rendering, async
> jobs, and the MCP server with rate limits, plus a web panel at `/panel`.

## How it fits together

| Piece        | Role                                                                 |
| ------------ | -------------------------------------------------------------------- |
| API (`src/`) | NestJS app, stateless, runs as several Swarm replicas                |
| Postgres     | Template ids and their storage paths, API keys (hashed)              |
| S3 storage   | Template files (`templates/`) and rendered results (`results/`)      |
| Redis        | BullMQ job queue for async renders, and their events across replicas |

In production, storage is your own S3-compatible provider (AWS S3, R2, Wasabi,
...): the Swarm stack doesn't run one. For local development, `compose.yaml`
runs [SeaweedFS](https://github.com/seaweedfs/seaweedfs) as a stand-in.

### Architecture

```mermaid
flowchart LR
  client["REST client"] -- "HTTP + API key" --> api
  agent["AI agent"] -- "MCP over HTTP" --> api
  ws["WebSocket client"] -- "Socket.IO /jobs" --> api

  subgraph swarm["Docker Swarm"]
    api["API replicas<br/>NestJS + Chromium"]
    pg[("Postgres<br/>templates, API keys")]
    redis[("Redis<br/>job queue, events,<br/>rate limits")]
  end

  s3[("S3 provider<br/>templates/ and results/")]

  api -- "template id → path,<br/>key lookups" --> pg
  api -- "queue jobs, job events,<br/>counters" --> redis
  api -- "read templates,<br/>store results" --> s3
```

### Rendering a template

```mermaid
flowchart TD
  req["POST /render<br/>templateId, data, format, size"] --> auth{"API key valid?"}
  auth -- no --> e401["401"]
  auth -- yes --> limit{"Within rate limits?"}
  limit -- no --> e429["429 + Retry-After"]
  limit -- yes --> mode{"?async=true"}

  mode -- no --> run
  mode -- yes --> enqueue["Queue job in Redis"] --> accepted["202 + jobId"]
  enqueue -. "a worker on any replica" .-> run

  subgraph run["Render pipeline"]
    direction TB
    load["Load template row (Postgres)<br/>and HTML (S3)"] --> fill["Fill with Handlebars"]
    fill --> chrome["Open in headless Chromium<br/>(no network by default)"]
    chrome --> out["PNG / PDF screenshot<br/>WebP via sharp"]
  end

  run -- sync --> file["200 + file download"]
  run -- async --> store["Store in S3 results/<br/>schedule cleanup in 15 min"]
```

### Following an async job

```mermaid
sequenceDiagram
  autonumber
  participant C as Client
  participant A as API (any replica)
  participant R as Redis (BullMQ)
  participant W as Worker (any replica)
  participant S as S3

  C->>A: POST /render?async=true
  A->>R: add job
  A-->>C: 202 { jobId, position, etaSeconds }
  C->>A: Socket.IO /jobs: subscribe { jobId }
  A-->>C: ack: current status
  R->>W: job
  W-->>R: active / progress
  R-->>A: queue events (every replica)
  A-->>C: job { status: processing, etaSeconds }
  W->>S: put results/{jobId}.png
  W->>R: completed + cleanup job (delay 15 min)
  R-->>A: completed
  A-->>C: job { status: completed, downloadUrl }
  C->>A: GET /jobs/:jobId/download?token=… (no API key needed)
  A->>S: get file
  A-->>C: file
  Note over R,S: 15 minutes later the cleanup job deletes the file<br/>and the job, and both URLs then answer 404
```

## Configuration

All settings are environment variables, validated at startup
([`src/config/env.ts`](src/config/env.ts), documented in
[`.env.example`](.env.example)). The app reads them from, in order:

1. the process environment (Docker `environment:` / `env_file:`)
2. `.env`, or the file named by `ENV_FILE`
3. `<NAME>_FILE`: any variable can point to a file holding its value, which is
   how Docker secrets (`/run/secrets/...`) are used. A value set directly wins.

**Passwords with special characters.** Any character works, but env files
need care:

- In `.env` and other env files, put a value with a `#` or spaces in single
  quotes: `DATABASE_PASSWORD='p#ss w$rd'`. Unquoted, everything from the `#` on
  is read as a comment, and Postgres then rejects the shortened password.
- Docker Compose replaces `$` in `compose.yaml` and in `env_file` files unless
  the value is in single quotes; elsewhere write `$$` for a `$`.
- A `<NAME>_FILE` secret avoids both: the file is used as is, only a final
  line break is dropped. `printf %s 'p#ss w$rd' | docker secret create
templater_db_password -`

If Postgres rejects the password, the app and `npm run migrate` stop at once with
this hint instead of retrying.

## Authentication

Every request needs `Authorization: Bearer <key>`, except `/health`, `/ready`
and the panel's own files.

- **Admin account**: the key is `ADMIN_API_KEY` (at least 32 characters).
  It manages client keys.
- **Client keys**: `tpl_<id>_<secret>`, created by the admin. Only a SHA-256 of
  the key is stored; the whole key is shown once, when it's created. Every key
  can list, read, preview and render templates.
- **Permissions**: a client key with `templates:write` can also create, edit
  and delete templates (over HTTP and MCP), for example an AI agent's key.
  Only the admin key manages keys.

```bash
# create a client key (optionally expiring)
curl -X POST localhost:3000/api-keys -H "Authorization: Bearer $ADMIN_API_KEY" \
  -H 'content-type: application/json' -d '{"name":"billing-service","expiresInDays":365}'

curl localhost:3000/api-keys -H "Authorization: Bearer $ADMIN_API_KEY"            # list
curl -X DELETE localhost:3000/api-keys/<id> -H "Authorization: Bearer $ADMIN_API_KEY"  # revoke

# rename, or change the expiry (null: never expires)
curl -X PATCH localhost:3000/api-keys/<id> -H "Authorization: Bearer $ADMIN_API_KEY" \
  -H 'content-type: application/json' -d '{"name":"billing","expiresAt":"2027-12-31"}'

# let a key manage templates (or [] to take it away)
curl -X PATCH localhost:3000/api-keys/<id> -H "Authorization: Bearer $ADMIN_API_KEY" \
  -H 'content-type: application/json' -d '{"permissions":["templates:write"]}'
```

At creation, give `expiresInDays` or `expiresAt` (an ISO date or time in the
future), or neither for a key that never expires. Revoked keys can't be
changed. The panel's **API keys** page (admin only) does all of this.

## Templates

A template is HTML with [Handlebars](https://handlebarsjs.com/guide/)
expressions. Values are HTML-escaped (`{{name}}`); use `{{{html}}}` only for
trusted markup. The admin and keys with `templates:write` manage templates; any
key can list, read and render them. Postgres keeps each template's id, name and storage path; the HTML is
stored in the bucket under `templates/<id>.hbs`.

```bash
curl -X POST localhost:3000/templates -H "Authorization: Bearer $ADMIN_API_KEY" \
  -H 'content-type: application/json' \
  -d '{"name":"invoice","html":"<div style=\"width:600px\">Hello {{customer.name}}</div>"}'
```

### Fields and preview

`GET /templates/:id/fields` lists the values a template reads, found by
parsing its Handlebars, with example data in the same shape. Types are `text`,
`html` (`{{{raw}}}`), `boolean` (only used by `{{#if}}`/`{{#unless}}`),
`object` and `list` (`{{#each}}`, with the fields of one item). Custom helpers
and partials can hide fields from it.

`POST /templates/preview` with `{html, data}` fills HTML (saved or not) without
rendering it, and answers `{html, fields, sample}`. The panel uses it for its
live preview.

## Panel

A web panel at **`/panel`** browses, previews and renders templates, and lets
keys allowed to manage templates create, upload, edit, duplicate and delete
them. Sign in with an API key. A side menu leads to Templates, API keys (admin)
and Help; the account menu copies the API and MCP addresses and signs out.

![The panel rendering an invoice template](docs/panel.png)

- **Fill & render**: a form built from the template's fields (text, lists you
  add rows to, nested objects, checkboxes for `{{#if}}` flags), or raw JSON.
  A live preview updates as you type; **Render** calls `POST /render` with the
  chosen format, size and options and shows the file with a download link.
  Values are remembered per template in the browser.
- **Use from code**: ready-to-copy `curl` and MCP calls for the template, with
  example data.
- **⋯ menu** on a template: copy its id or link, download its HTML, duplicate,
  delete.
- **Edit** (can manage templates): the HTML with a live preview, the fields it reads, and
  **Replace from file**. Leaving with unsaved changes asks first.
- **API keys** (admin): create keys with a name, an optional expiry date and
  **Can manage templates** (the key is shown once, with a copy button); rename
  them, change their expiry or permission, and revoke them.
- **New** (can manage templates), blank or from an uploaded file: start from a starter template or an HTML
  file; dropping a file on the page does the same.

The page is static, served by the app with a strict Content-Security-Policy.
Previews are filled HTML in a sandboxed frame with scripts off, so a template
that builds its content with JavaScript only shows it in the rendered file.
The key stays in the browser tab (or in local storage with **Remember on this
device**). Set `PANEL_ENABLED=false` to turn the panel off.

## Rendering

```bash
curl -X POST localhost:3000/render -H "Authorization: Bearer $API_KEY" \
  -H 'content-type: application/json' -o invoice.png \
  -d '{"templateId":"<id>","data":{"customer":{"name":"Ana"}},"format":"png"}'
```

| Field                   | Default       |                                                                                                        |
| ----------------------- | ------------- | ------------------------------------------------------------------------------------------------------ |
| `templateId`            | required      |                                                                                                        |
| `data`                  | `{}`          | values for the template                                                                                |
| `format`                | `png`         | `png`, `webp` or `pdf`                                                                                 |
| `width`, `height`       | content size  | CSS pixels. Neither: cropped to the content. Width only: full content height. Both: exactly that size. |
| `scale`                 | `1`           | pixel ratio for PNG/WebP (`2` for retina)                                                              |
| `quality`               | `90`          | WebP quality                                                                                           |
| `transparent`           | `false`       | PNG/WebP without the white background                                                                  |
| `pageSize`, `landscape` | content size  | PDF paper size: `A3`, `A4`, `A5`, `Letter`, `Legal`                                                    |
| `filename`              | template name | download name, without extension                                                                       |

The response is the file, with `Content-Disposition: attachment`.

Templates can't load anything over the network unless `RENDER_ALLOW_NETWORK=true`:
inline images and fonts as `data:` URLs. Errors: 400 invalid request, 404 unknown
template, 422 Handlebars error, 504 render took longer than `RENDER_TIMEOUT_MS`.

## Async rendering

Add `?async=true` to `POST /render`: it answers `202 Accepted` at once, with a
`jobId` (also in the `Location` header) instead of the file.

```bash
curl -X POST 'localhost:3000/render?async=true' -H "Authorization: Bearer $API_KEY" \
  -H 'content-type: application/json' -d '{"templateId":"<id>","format":"pdf"}'
# {"jobId":"9c14e481-...","token":"9c14e481-...","status":"queued","position":3,"etaSeconds":4,"createdAt":"..."}
```

`GET /jobs/:jobId` reports the job. Every response has `jobId` (also sent as
`token`, a deprecated alias kept for older clients):

| `status`     | Also has                                                                |
| ------------ | ----------------------------------------------------------------------- |
| `queued`     | `position` (jobs ahead), `etaSeconds`                                   |
| `processing` | `etaSeconds`                                                            |
| `completed`  | `result`: `downloadUrl`, `filename`, `contentType`, `size`, `expiresAt` |
| `failed`     | `error`                                                                 |

Only the key that queued a job, and the admin, can see its status (404 for
anyone else).

**Download link:** `downloadUrl` is `/jobs/:jobId/download?token=<secret>`. The
secret is 43 random characters made for that job, so the link works without an
`Authorization` header: open it in a browser, put it in an `<img>`, or hand it
to someone else. Anyone holding the link can download the file until it
expires, so share it like you would the file. A wrong secret answers 404.
`GET /jobs/:jobId/download` without the secret still works with the owner's or
the admin's API key.

**Expiry:** `RESULT_TTL_SECONDS` (15 minutes by default) after a job finishes,
its file is deleted and the job forgotten: both endpoints answer 404. The
deletion is a delayed BullMQ job, so it survives restarts and runs once.

**ETA:** the queue position, the number of renders all workers run at once, and
a moving average of recent render times (2 s until measured).

### Following a job over WebSocket

Socket.IO namespace `/jobs`, WebSocket transport only. Authenticate with the
API key in `auth.token` (or an `Authorization` header); a missing or invalid key
fails the connection with `connect_error` "Unauthorized".

```js
import { io } from 'socket.io-client';

const socket = io('https://templater.example.com/jobs', {
  transports: ['websocket'],
  auth: { token: process.env.API_KEY },
});
socket.on('job', (job) => {
  // same shape as GET /jobs/:jobId; sent on start, progress, completion, failure
  if (job.status === 'completed') download(job.result.downloadUrl);
});
const now = await socket.emitWithAck('subscribe', { jobId }); // current status
```

Every replica hears every job event from Redis and tells its own sockets, so
clients can connect to any replica. Set `RENDER_WORKER=false` on replicas that
should only serve the API.

## MCP server

`/mcp` is a [Model Context Protocol](https://modelcontextprotocol.io) server
over Streamable HTTP (it answers with JSON, or streams server-sent events when
it reports progress). It's stateless, so any replica serves any request. It
uses the same API keys:

```json
{
  "mcpServers": {
    "templater": {
      "type": "http",
      "url": "https://templater.example.com/mcp",
      "headers": { "Authorization": "Bearer tpl_..." }
    }
  }
}
```

| Tool                                 |                                                                                                                             |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| `list_templates`                     | ids and names                                                                                                               |
| `get_template`                       | a template's HTML, to see which data it expects                                                                             |
| `render_template`                    | render with the same options as `POST /render`; waits up to `waitSeconds` (30), returns PNG/WebP inline and a download link |
| `get_render_job`                     | status of a render that wasn't done in time                                                                                 |
| `create_template`, `update_template` | admin key, or a key with `templates:write`                                                                                  |

Renders from MCP go through the job queue, so they share the workers, ETA and
15-minute expiry. Set `PUBLIC_URL` to get absolute download links. Browser-based
MCP clients on other sites need their hostname in `MCP_ALLOWED_ORIGINS`.

The older HTTP+SSE transport (protocol revision 2024-11-05, separate `/sse`
endpoint) isn't served; current clients use Streamable HTTP.

## Rate limits

Per API key, shared by all replicas through Redis; `429` with `Retry-After`
when exceeded. The admin key and `/health`, `/ready` are not limited.

- `RATE_LIMIT_PER_MINUTE` (300): all HTTP requests, `/mcp` included.
- `RENDER_RATE_LIMIT_PER_MINUTE` (60): renders, from `POST /render` (sync or
  async) and the MCP `render_template` tool.

## Endpoints

| Method | Path                            | Who                      |                                                 |
| ------ | ------------------------------- | ------------------------ | ----------------------------------------------- |
| GET    | `/health`                       | anyone                   | liveness                                        |
| GET    | `/ready`                        | anyone                   | Postgres, storage and Redis reachable, else 503 |
| POST   | `/api-keys`                     | admin                    | create a client key                             |
| GET    | `/api-keys`                     | admin                    | list keys                                       |
| PATCH  | `/api-keys/:id`                 | admin                    | rename, change expiry                           |
| DELETE | `/api-keys/:id`                 | admin                    | revoke a key                                    |
| GET    | `/templates`                    | any key                  | list templates                                  |
| GET    | `/templates/:id`                | any key                  | one template                                    |
| GET    | `/templates/:id/source`         | any key                  | its HTML                                        |
| GET    | `/templates/:id/fields`         | any key                  | the values it reads, with example data          |
| POST   | `/templates/preview`            | any key                  | fill `{html, data}` without rendering           |
| POST   | `/templates`                    | admin, `templates:write` | create `{name, html}`                           |
| PATCH  | `/templates/:id`                | admin, `templates:write` | change name and/or html                         |
| DELETE | `/templates/:id`                | admin, `templates:write` | delete                                          |
| POST   | `/render`                       | any key                  | render, answer with the file                    |
| POST   | `/render?async=true`            | any key                  | queue a render, answer 202 with a jobId         |
| GET    | `/jobs/:jobId`                  | owner, admin             | job status, position, ETA                       |
| GET    | `/jobs/:jobId/download?token=…` | anyone with the link     | the finished file                               |
| GET    | `/jobs/:jobId/download`         | owner, admin             | the finished file                               |
| WS     | `/jobs` (Socket.IO)             | any key                  | `subscribe` to a jobId, receive `job` events    |
| POST   | `/mcp`                          | any key                  | MCP server (Streamable HTTP)                    |
| GET    | `/me`                           | any key                  | who the key belongs to and its role             |
| GET    | `/panel/`                       | anyone                   | the web panel (its calls need a key)            |

## Local development

```bash
mkdir -p secrets
openssl rand -hex 32 > secrets/admin_api_key.txt
openssl rand -hex 16 > secrets/db_password.txt
openssl rand -hex 16 > secrets/s3_secret_key.txt

# dependencies only, then run the app from source
docker compose up -d postgres redis seaweedfs storage-init
cp .env.example .env   # set ADMIN_API_KEY, DATABASE_PASSWORD, S3_SECRET_ACCESS_KEY from secrets/
npm ci
npm run start:dev      # applies migrations as it starts

# or everything in containers (uses .env.docker and the secrets above)
docker compose --profile app up --build
```

Rendering needs Chrome or Chromium: set `CHROMIUM_PATH` in `.env` when running
from source.

Tests: `npm test` (unit), `npm run test:e2e` (needs the compose dependencies
running, and `CHROMIUM_PATH`).

## CI and the Docker image

- **CI** ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs on every
  pull request and push to `main`: lint, typecheck, unit tests, then the e2e
  tests against Postgres, Redis and SeaweedFS from `compose.yaml` and the
  runner's Chrome.
- **Docker image** ([`.github/workflows/docker.yml`](.github/workflows/docker.yml))
  publishes `ghcr.io/murilopereirame/templater` after the tests pass:
  - push to `main` → `latest`, `main`, `sha-<commit>`
  - tag `v1.2.3` → `1.2.3`, `1.2`, `1`
  - pull requests → built to check the Dockerfile, not published
  - **on demand**: Actions → _Docker image_ → _Run workflow_, on any branch,
    with an optional extra tag, platforms (`linux/amd64`, `linux/arm64` or
    both), whether to publish, and whether to skip the tests.

The first published image is a private package; make it public or grant your
Swarm nodes access under the repository's _Packages_, and `docker login ghcr.io`
on the nodes if it stays private.

## Deploying on Docker Swarm

```bash
# CI publishes ghcr.io/murilopereirame/templater (see above), or build your own:
docker build -t templater:latest .

openssl rand -hex 32 | docker secret create templater_admin_api_key -
openssl rand -hex 16 | docker secret create templater_db_password -
printf %s "$YOUR_S3_SECRET_KEY" | docker secret create templater_s3_secret_key -

TEMPLATER_IMAGE=ghcr.io/murilopereirame/templater:latest \
S3_ENDPOINT=https://s3.example.com S3_REGION=us-east-1 \
S3_BUCKET=templater S3_ACCESS_KEY_ID=AKIA... \
  docker stack deploy -c deploy/docker-stack.yml templater
```

Leave `S3_ENDPOINT` unset for AWS S3, and set `S3_FORCE_PATH_STYLE=false` for
providers that only accept virtual-host URLs.

**Cloudflare R2:** `S3_ENDPOINT=https://<ACCOUNT_ID>.r2.cloudflarestorage.com`
(`<ACCOUNT_ID>.eu.r2.cloudflarestorage.com` for EU-jurisdiction buckets, no
bucket in the URL), `S3_REGION=auto`, `S3_FORCE_PATH_STYLE=true`. Create an
R2 API token with Object Read & Write on the bucket and use its **Access Key
ID** (32 hex characters) and **Secret Access Key** (64 hex characters), not the
token value: a token value or a region like `weur` makes every upload fail
with `SignatureDoesNotMatch`. The app logs a warning at startup when the R2
settings look wrong. Whitespace around the S3 keys is ignored.

**Before the first deploy, on your S3 provider:**

1. Create the bucket (`S3_BUCKET`). The access key needs list, read, write and
   delete on it.
2. Recommended: a lifecycle rule that expires objects under `results/` after
   1 day, as a backstop for the app's own 15-minute cleanup.

Each replica applies pending database migrations when it starts, before it
takes requests. A Postgres advisory lock makes replicas that start together
take turns, so the first one migrates and the rest find nothing to do; a failed
migration stops the replica, and with `failure_action: rollback` the update is
rolled back. To migrate by hand instead, set `DATABASE_MIGRATE_ON_START=false`
and run `node dist/database/migrate.js` (or `npm run migrate`) with the same
settings; it takes the same lock.

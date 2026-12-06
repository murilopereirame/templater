# Templater

Fill an HTML template with data and get it back as an image or PDF.
NestJS + TypeScript, Postgres, Redis and S3-compatible storage, deployed on
Docker Swarm.

> Status: all four planned steps are in: auth, templates and rendering, async
> jobs, and the MCP server with rate limits.

## How it fits together

| Piece | Role |
| --- | --- |
| API (`src/`) | NestJS app, stateless, runs as several Swarm replicas |
| Postgres | Template ids and their storage paths, API keys (hashed) |
| S3 storage | Template files (`templates/`) and rendered results (`results/`) |
| Redis | BullMQ job queue for async renders, and their events across replicas |

In production, storage is your own S3-compatible provider (AWS S3, R2, Wasabi,
...): the Swarm stack doesn't run one. For local development, `compose.yaml`
runs [SeaweedFS](https://github.com/seaweedfs/seaweedfs) as a stand-in.

## Configuration

All settings are environment variables, validated at startup
([`src/config/env.ts`](src/config/env.ts), documented in
[`.env.example`](.env.example)). The app reads them from, in order:

1. the process environment (Docker `environment:` / `env_file:`)
2. `.env`, or the file named by `ENV_FILE`
3. `<NAME>_FILE`: any variable can point to a file holding its value, which is
   how Docker secrets (`/run/secrets/...`) are used. A value set directly wins.

## Authentication

Every request needs `Authorization: Bearer <key>`, except `/health` and `/ready`.

- **Admin account**: the key is `ADMIN_API_KEY` (at least 32 characters).
  It manages client keys.
- **Client keys**: `tpl_<id>_<secret>`, created by the admin. Only a SHA-256 of
  the key is stored; the whole key is shown once, when it's created.

```bash
# create a client key (optionally expiring)
curl -X POST localhost:3000/api-keys -H "Authorization: Bearer $ADMIN_API_KEY" \
  -H 'content-type: application/json' -d '{"name":"billing-service","expiresInDays":365}'

curl localhost:3000/api-keys -H "Authorization: Bearer $ADMIN_API_KEY"            # list
curl -X DELETE localhost:3000/api-keys/<id> -H "Authorization: Bearer $ADMIN_API_KEY"  # revoke
```

## Templates

A template is HTML with [Handlebars](https://handlebarsjs.com/guide/)
expressions. Values are HTML-escaped (`{{name}}`); use `{{{html}}}` only for
trusted markup. The admin manages templates; any key can list, read and render
them. Postgres keeps each template's id, name and storage path; the HTML is
stored in the bucket under `templates/<id>.hbs`.

```bash
curl -X POST localhost:3000/templates -H "Authorization: Bearer $ADMIN_API_KEY" \
  -H 'content-type: application/json' \
  -d '{"name":"invoice","html":"<div style=\"width:600px\">Hello {{customer.name}}</div>"}'
```

## Rendering

```bash
curl -X POST localhost:3000/render -H "Authorization: Bearer $API_KEY" \
  -H 'content-type: application/json' -o invoice.png \
  -d '{"templateId":"<id>","data":{"customer":{"name":"Ana"}},"format":"png"}'
```

| Field | Default | |
| --- | --- | --- |
| `templateId` | required | |
| `data` | `{}` | values for the template |
| `format` | `png` | `png`, `webp` or `pdf` |
| `width`, `height` | content size | CSS pixels. Neither: cropped to the content. Width only: full content height. Both: exactly that size. |
| `scale` | `1` | pixel ratio for PNG/WebP (`2` for retina) |
| `quality` | `90` | WebP quality |
| `transparent` | `false` | PNG/WebP without the white background |
| `pageSize`, `landscape` | content size | PDF paper size: `A3`, `A4`, `A5`, `Letter`, `Legal` |
| `filename` | template name | download name, without extension |

The response is the file, with `Content-Disposition: attachment`.

Templates can't load anything over the network unless `RENDER_ALLOW_NETWORK=true`:
inline images and fonts as `data:` URLs. Errors: 400 invalid request, 404 unknown
template, 422 Handlebars error, 504 render took longer than `RENDER_TIMEOUT_MS`.

## Async rendering

Add `?async=true` to `POST /render`: it answers `202 Accepted` at once, with a
token (also in the `Location` header) instead of the file.

```bash
curl -X POST 'localhost:3000/render?async=true' -H "Authorization: Bearer $API_KEY" \
  -H 'content-type: application/json' -d '{"templateId":"<id>","format":"pdf"}'
# {"token":"9c14e481-...","status":"queued","position":3,"etaSeconds":4,"createdAt":"..."}
```

`GET /jobs/:token` reports the job:

| `status` | Also has |
| --- | --- |
| `queued` | `position` (jobs ahead), `etaSeconds` |
| `processing` | `etaSeconds` |
| `completed` | `result`: `downloadUrl`, `filename`, `contentType`, `size`, `expiresAt` |
| `failed` | `error` |

`GET /jobs/:token/download` serves the file. Only the key that queued a job,
and the admin, can see it (404 for anyone else).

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
  // same shape as GET /jobs/:token; sent on start, progress, completion, failure
  if (job.status === 'completed') download(job.result.downloadUrl);
});
const now = await socket.emitWithAck('subscribe', { token }); // current status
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

| Tool | |
| --- | --- |
| `list_templates` | ids and names |
| `get_template` | a template's HTML, to see which data it expects |
| `render_template` | render with the same options as `POST /render`; waits up to `waitSeconds` (30), returns PNG/WebP inline and a download link |
| `get_render_job` | status of a render that wasn't done in time |
| `create_template`, `update_template` | admin key only |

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

| Method | Path | Who | |
| --- | --- | --- | --- |
| GET | `/health` | anyone | liveness |
| GET | `/ready` | anyone | Postgres, storage and Redis reachable, else 503 |
| POST | `/api-keys` | admin | create a client key |
| GET | `/api-keys` | admin | list keys |
| DELETE | `/api-keys/:id` | admin | revoke a key |
| GET | `/templates` | any key | list templates |
| GET | `/templates/:id` | any key | one template |
| GET | `/templates/:id/source` | any key | its HTML |
| POST | `/templates` | admin | create `{name, html}` |
| PATCH | `/templates/:id` | admin | change name and/or html |
| DELETE | `/templates/:id` | admin | delete |
| POST | `/render` | any key | render, answer with the file |
| POST | `/render?async=true` | any key | queue a render, answer 202 with a token |
| GET | `/jobs/:token` | owner, admin | job status, position, ETA |
| GET | `/jobs/:token/download` | owner, admin | the finished file |
| WS | `/jobs` (Socket.IO) | any key | `subscribe` to a token, receive `job` events |
| POST | `/mcp` | any key | MCP server (Streamable HTTP) |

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
npm run build && npm run migrate
npm run start:dev

# or everything in containers (uses .env.docker and the secrets above)
docker compose --profile app up --build
```

Rendering needs Chrome or Chromium: set `CHROMIUM_PATH` in `.env` when running
from source.

Tests: `npm test` (unit), `npm run test:e2e` (needs the compose dependencies
running and migrated, and `CHROMIUM_PATH`).

## Deploying on Docker Swarm

```bash
docker build -t templater:latest .   # push it to your registry, set TEMPLATER_IMAGE

openssl rand -hex 32 | docker secret create templater_admin_api_key -
openssl rand -hex 16 | docker secret create templater_db_password -
printf %s "$YOUR_S3_SECRET_KEY" | docker secret create templater_s3_secret_key -

TEMPLATER_IMAGE=registry.example.com/templater:1.0.0 \
S3_ENDPOINT=https://s3.example.com S3_REGION=us-east-1 \
S3_BUCKET=templater S3_ACCESS_KEY_ID=AKIA... \
  docker stack deploy -c deploy/docker-stack.yml templater
```

Leave `S3_ENDPOINT` unset for AWS S3, and set `S3_FORCE_PATH_STYLE=false` for
providers that only accept virtual-host URLs.

**Before the first deploy, on your S3 provider:**

1. Create the bucket (`S3_BUCKET`). The access key needs list, read, write and
   delete on it.
2. Recommended: a lifecycle rule that expires objects under `results/` after
   1 day, as a backstop for the app's own 15-minute cleanup.

The `migrate` service applies database migrations once per deploy (under a
Postgres advisory lock), so API replicas never migrate at boot.

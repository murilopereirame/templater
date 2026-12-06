# Templater

Fill an HTML template with data and get it back as an image or PDF.
NestJS + TypeScript, Postgres, Redis and S3-compatible storage, deployed on
Docker Swarm.

> Status: **step 2 of 4** (templates and rendering). Async jobs with
> WebSockets and file expiry, then the MCP server, come next.

## How it fits together

| Piece | Role |
| --- | --- |
| API (`src/`) | NestJS app, stateless, runs as several Swarm replicas |
| Postgres | Template ids and their storage paths, API keys (hashed) |
| S3 storage | Template files (`templates/`) and rendered results (`results/`) |
| Redis | Job queue and cross-replica events (from step 3) |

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

## Endpoints so far

| Method | Path | Who | |
| --- | --- | --- | --- |
| GET | `/health` | anyone | liveness |
| GET | `/ready` | anyone | Postgres and storage reachable, else 503 |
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

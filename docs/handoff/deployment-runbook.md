# Dash5 — Deployment Runbook

This document covers how to deploy Dash5 to staging and production, what to verify after a TethysDash backend update, and how to roll back if something goes wrong.

---

## Table of Contents

1. [Environments](#environments)
2. [Deploy to Staging](#deploy-to-staging)
3. [Deploy to Production Mirror](#deploy-to-production-mirror)
4. [Real Production (okeanids)](#real-production-okeanids)
5. [After a TethysDash Backend Update](#after-a-tethysdash-backend-update)
6. [Rollback](#rollback)
7. [Environment Variables](#environment-variables)

---

## Environments

There are three environments:

| Environment       | Server               | Port | Image tag     | Auto-update                                   |
| ----------------- | -------------------- | ---- | ------------- | --------------------------------------------- |
| Staging           | `tethysdash2`        | 4050 | `:staging`    | Yes — Watchtower auto-pulls when CI publishes |
| Production mirror | `tethysdash2`        | 4051 | `:production` | No — manual pull required                     |
| Real production   | `okeanids.mbari.org` | —    | —             | Managed by Carlos Rueda                       |

`tethysdash2` is the **staging server**. It hosts two services: `dash5` (staging, port 4050) and `dash5-production` (production mirror, port 4051). The real production environment at `okeanids.mbari.org` is managed separately by Carlos — do not deploy there without coordinating with him.

---

## Deploy to Staging

Staging deploys from the `develop` branch. Watchtower monitors the `:staging` image tag and pulls automatically when CI publishes a new one.

```bash
git checkout develop && git pull
yarn version:patch
```

That's it. No server action needed — Watchtower handles the pull and restart on `tethysdash2:4050`.

> **Common mistake:** running `yarn version:patch` from `main` when the intent was staging. Always tag from `develop` for staging. Check your branch before running.

---

## Deploy to Production Mirror

The production mirror (`tethysdash2:4051`) is manually updated from the `main` branch.

```bash
# 1. Merge develop into main
git checkout main && git pull
git merge --ff-only origin/develop   # use --no-ff if branches have diverged
git push

# 2. Tag and publish the :production image
yarn version:patch
# yarn version:patch pushes the tag and returns immediately.
# CI then builds and publishes the :production image asynchronously.
# Wait for the release workflow to finish in GitHub Actions before continuing —
# pulling before CI completes will pull the previous image.

# 3. Pull and restart on tethysdash2 (only after CI workflow completes)
cd ~/lrauv-dash-5
docker compose -f compose.yml pull dash5-production && docker compose -f compose.yml up -d dash5-production
```

Step 3 must be run on the `tethysdash2` server. The app lives in `~/lrauv-dash-5` and uses `compose.yml` (not `docker-compose.yml`). If you do not have SSH access, ask Carlos R. to run step 3.

---

## Real Production (okeanids)

`okeanids.mbari.org` is the live production server used by MBARI operators. Carlos Rueda manages it. Do not deploy there directly. Coordinate with Carlos when a production release is ready.

---

## After a TethysDash Backend Update

Whenever Carlos deploys a new version of TethysDash (to `tethysdash2` or `okeanids`), audit all Dash5 API calls against the new OpenAPI spec before assuming anything works.

### Get the new spec

Fetch from the server that was actually updated — not always from `okeanids`:

```bash
# Production update (okeanids)
curl https://okeanids.mbari.org/TethysDash/q/openapi?format=json > /tmp/tethysdash-openapi.json

# Staging-only update (tethysdash2) — replace <host> with the tethysdash2 hostname
curl http://<tethysdash2-host>/TethysDash/q/openapi?format=json > /tmp/tethysdash-openapi.json
```

Browse interactively on the server that was updated:

- Production: https://okeanids.mbari.org/TethysDash/q/swagger-ui/
- Staging: same path on the tethysdash2 host

### What to check

For every file in `packages/api-client/src/axios/`, compare every query param sent against the spec. The most critical endpoints are:

| File                             | Endpoint                         |
| -------------------------------- | -------------------------------- |
| `Event/getEvents.ts`             | `GET /events`                    |
| `Command/createCommand.ts`       | `POST /commands`                 |
| `Command/deleteCommandQueue.ts`  | `DELETE /commands/queue`         |
| `Deployment/getCommandStatus.ts` | `GET /deployments/commandStatus` |
| `Info/getVPos.ts`                | `GET /vpos`                      |

### Red flags in the browser console

Any of these means run the audit immediately:

- `400 Bad Request` on `/TethysDash/api/events`
- `400 Bad Request` on `/TethysDash/api/commands`
- `Error sending command: Request failed with status code 400`

### Known breakage pattern

Past TethysDash updates have silently removed query params that Dash5 was sending, causing 400 errors on all event and command queries. Do not assume a new TethysDash deploy is harmless — always check the console and spot-test a command send on a sim vehicle.

---

## Rollback

### Staging rollback

Each staging deploy publishes a versioned tag (`:staging-X.Y.Z`) alongside `:staging`. To roll back, update the `dash5` service on `tethysdash2` to use the previous versioned tag:

```bash
# On tethysdash2 — edit ~/lrauv-dash-5/compose.yml to pin the image to the previous :staging-X.Y.Z tag,
# then restart the service
cd ~/lrauv-dash-5
docker compose -f compose.yml up -d dash5
```

`compose.yml` lives only on `tethysdash2` — it is not in this repo. If you do not have SSH access, ask Carlos R. to make the change.

Then revert or fix on `develop` and redeploy normally (`yarn version:patch`). Once the fixed image has been published by CI, restore `compose.yml` to use `:staging` (not the pinned tag) and restart the service so Watchtower resumes auto-updates.

### Production mirror rollback

Production only ever publishes `:production` — there is no versioned production tag. To roll back, find the previous image digest in the registry history (Docker Hub: `mbari/lrauv-dash-5`, or GHCR: `ghcr.io/mbari-org/lrauv-dash-5`) and pin the service to that digest in `~/lrauv-dash-5/compose.yml` on `tethysdash2`, then run `cd ~/lrauv-dash-5 && docker compose -f compose.yml up -d dash5-production`. `compose.yml` lives only on `tethysdash2` — it is not in this repo. If you do not have SSH access, ask Carlos R. to make the change.

---

## Environment Variables

The app reads configuration from `apps/lrauv-dash2/.env.local` for **local development only**. This file is not committed to the repo.

For deployed environments, `NEXT_PUBLIC_*` variables are baked into the static bundle at CI build time from GitHub Actions secrets and variables — they are not read from `.env.local` on the server. Changing `.env.local` on `tethysdash2` will not update a deployed build. To change a `NEXT_PUBLIC_*` value in a deployment, update the GitHub Actions secret/variable and cut a new tag.

`API_TIMEOUT` (the one non-`NEXT_PUBLIC` variable) is a local dev override only and has no effect on deployed images.

Key variables are listed in `apps/lrauv-dash2/.env.example` for local development; deployed `NEXT_PUBLIC_*` values come from the GitHub Actions variables/secrets used by `.github/workflows/release.yml`. `API_TIMEOUT` is an additional local-only override not present in that file:

| Variable                          | Purpose                                                                           |
| --------------------------------- | --------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_API_HOST`            | Widget data host (vehicle diagram JSON)                                           |
| `NEXT_PUBLIC_BASE_URL`            | TethysDash API base URL                                                           |
| `NEXT_PUBLIC_ODSS2BASE_URL`       | ODSS2 API base URL                                                                |
| `NEXT_PUBLIC_WEBSOCKET_URL`       | WebSocket URL for live vehicle events                                             |
| `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` | Google Maps tile key                                                              |
| `NEXT_PUBLIC_ESRI_API_KEY`        | ESRI tile key                                                                     |
| `API_TIMEOUT`                     | Optional local override for Axios request timeout in milliseconds (default: 5000) |

---

_Last updated: December 2026_

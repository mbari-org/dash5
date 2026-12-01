# Dash5 — New Developer Onboarding Guide

This document will get you from zero to a running local dev environment and give you enough context to start contributing to Dash5 confidently.

---

## Table of Contents

1. [What is Dash5?](#what-is-dash5)
2. [Prerequisites](#prerequisites)
3. [Clone and Install](#clone-and-install)
4. [Project Structure](#project-structure)
5. [Running the Dev Server](#running-the-dev-server)
6. [Making Changes — The Critical "Rebuild" Rule](#making-changes--the-critical-rebuild-rule)
7. [Running Tests](#running-tests)
8. [Code Style and Conventions](#code-style-and-conventions)
9. [Branching and Pull Request Workflow](#branching-and-pull-request-workflow)
10. [Who to Ask](#who-to-ask)

---

## What is Dash5?

Dash5 is the fifth-generation operator dashboard for MBARI's **LRAUV** (Long-Range Autonomous Underwater Vehicle) fleet. It is a React + Next.js web application that gives engineers real-time situational awareness of deployed vehicles: their location, depth, science data, mission schedules, notifications, and more.

The repo is a **Yarn monorepo** managed with [Turborepo](https://turbo.build/repo). It contains:

| Path                   | What it is                                                        |
| ---------------------- | ----------------------------------------------------------------- |
| `apps/lrauv-dash2/`    | The main Next.js application (the actual dashboard UI)            |
| `packages/react-ui/`   | Shared React component library (Storybook-documented)             |
| `packages/api-client/` | Typed Axios + React Query wrappers for the TethysDash backend API |
| `packages/utils/`      | Common helpers shared across packages                             |

---

## Prerequisites

You need the following tools installed before you can run the project.

### Node.js — version 22.x

The project requires **Node 22** (LTS). We strongly recommend managing Node versions with [nvm](https://github.com/nvm-sh/nvm):

```bash
# Install nvm (skip if already installed)
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.39.7/install.sh | bash

# Reload your shell, then:
nvm install 22
nvm use 22
nvm alias default 22

# Confirm
node --version   # should print v22.x.x
```

### Yarn — version 1.22.x

```bash
npm install -g yarn@1.22
yarn --version   # should print 1.22.x
```

### Git

Make sure you have Git configured with your GitHub credentials (SSH key or HTTPS token) and that you have access to the `mbari-org/dash5` repository.

---

## Clone and Install

```bash
# Clone the repo (use SSH if you have a key set up)
git clone git@github.com:mbari-org/dash5.git
cd dash5

# Install all workspace dependencies (this takes ~1–2 minutes the first time)
yarn install
```

`yarn install` installs dependencies for every package in the monorepo in one pass. You do **not** need to `cd` into individual packages and run install separately.

---

## Project Structure

```
dash5/
├── apps/
│   └── lrauv-dash2/           # Next.js app
│       ├── components/        # App-level React components and context providers
│       ├── lib/               # Custom hooks, utilities, and helpers
│       ├── pages/             # Next.js file-based routes
│       │   ├── index.tsx      # Overview map (home page)
│       │   └── vehicle/       # Per-vehicle deployment views
│       └── styles/            # Global CSS
├── packages/
│   ├── react-ui/
│   │   └── src/               # Shared component library
│   │       ├── Cells/         # Small display units
│   │       ├── Charts/
│   │       ├── Forms/
│   │       ├── Map/           # Leaflet/map components
│   │       ├── Modal/         # Base modal primitives
│   │       ├── Modals/        # Domain-specific modal components
│   │       ├── Tables/
│   │       └── ...
│   ├── api-client/
│   │   └── src/
│   │       ├── axios/         # Raw Axios request functions
│   │       └── react-query/   # React Query hooks wrapping the Axios calls
│   └── utils/
│       └── src/               # Pure helper functions (date, string, logging, etc.)
├── docs/
│   └── handoff/               # Handoff and onboarding documentation (you are here)
├── CLAUDE.md                  # AI assistant instructions — useful reading for conventions
└── README.md                  # Quick-start overview
```

### Key files to know

| File                                                     | Role                                            |
| -------------------------------------------------------- | ----------------------------------------------- |
| `apps/lrauv-dash2/pages/_app.tsx`                        | App entry point — providers, global layout      |
| `apps/lrauv-dash2/components/Layout.tsx`                 | Main shell: nav, sidebar, modal triggers        |
| `apps/lrauv-dash2/components/SelectedStationContext.tsx` | React context for map station selection state   |
| `packages/react-ui/src/index.ts`                         | Public exports for the component library        |
| `packages/api-client/src/index.ts`                       | Public exports for the API client               |
| `CLAUDE.md`                                              | Project coding conventions — good early reading |

---

## Running the Dev Server

### 1. Build the packages first

The three shared packages have different rebuild behavior:

- **`@mbari/react-ui`** — `main` points to `src/index.ts` and Next.js has `transpilePackages` configured, so TypeScript/TSX edits are picked up by HMR without a rebuild. Exception: if you change styles, rebuild to regenerate `dist/mbari-ui.css`. When in doubt, rebuild — it is fast and avoids subtle stale-state issues.

- **`@mbari/api-client`** and **`@mbari/utils`** — both have an `exports` field that directs webpack to pre-built `dist/` files. **Any change to either requires a rebuild** before the app reflects it. HMR will not pick these up.

As a safe default, build all three before starting the dev server for the first time:

```bash
# From the repo root
yarn workspace @mbari/react-ui build
yarn workspace @mbari/api-client build
yarn workspace @mbari/utils build
```

### 2. Start the dev server

```bash
cd apps/lrauv-dash2
yarn dev
```

This starts two processes on the same terminal:

- **Next.js dev server** on `http://localhost:3000`
- **API proxy** on `http://localhost:3002` (forwards requests to the TethysDash backend)

Wait until the terminal prints:

```
✓ Ready in Xs
```

Then open `http://localhost:3000` in your browser.

> **Note:** The app proxies API calls to the TethysDash production server (`okeanids.mbari.org`) — not a separate staging instance. Ask Emme or the team for the correct `.env.local` file if the app shows connection errors on startup.

---

## Making Changes — The Critical "Rebuild" Rule

This is the most important thing to understand about the local dev loop.

**Editing `apps/lrauv-dash2/`** — HMR picks up changes automatically. No restart needed.

**Editing TypeScript/TSX in `packages/react-ui/`** — HMR picks these up too, because the package is compiled in-place by Next.js via `transpilePackages`. No rebuild needed for TS/TSX changes. Exception: if you change styles, rebuild to regenerate the CSS:

```bash
yarn workspace @mbari/react-ui build
```

**Editing anything in `packages/api-client/` or `packages/utils/`** — always requires a rebuild, because webpack resolves both through pre-built `dist/` files. After rebuilding, always restart the dev server to ensure the new output is picked up cleanly:

```bash
# From the repo root (rebuild whichever package you changed):
yarn workspace @mbari/api-client build
yarn workspace @mbari/utils build

# Restart the dev server (required after every rebuild):
lsof -ti :3000 | xargs kill -9 2>/dev/null
lsof -ti :3002 | xargs kill -9 2>/dev/null
rm -rf apps/lrauv-dash2/.next
cd apps/lrauv-dash2 && yarn dev
```

---

## Running Tests

There are two separate test suites. Both must pass before any PR is marked ready for review.

### Unit / component tests (Jest)

```bash
# Individual shared packages
yarn workspace @mbari/react-ui test
yarn workspace @mbari/api-client test
yarn workspace @mbari/utils test

# App unit tests only (Jest, not Playwright)
yarn workspace @mbari/lrauv-dash2 test:ci

# Single test file in the app
yarn workspace @mbari/lrauv-dash2 test:ci -- --testPathPattern=CommsSection
```

Expected: 54 suites, all passed.

> **Note:** `yarn test` at the repo root runs `turbo run test`, which triggers each workspace's `test` script — including Playwright for the app. Use `test:ci` when you only want Jest.

### End-to-end tests (Playwright)

Playwright is the original end-to-end test suite and is still active. Emme Wiederhold runs Playwright from the repo root when reviewing PRs. Always run it before requesting review.

```bash
# From the repo root (Emme's way — required before every PR)
yarn workspace @mbari/lrauv-dash2 test

# Alternatively, from the app directory
cd apps/lrauv-dash2
yarn test
```

Expected: 4 tests, all passed. Playwright starts the dev server automatically and reuses it if already running.

> **Important:** Do not rely on Jest alone. A clean Jest run does not mean Playwright passes. Both suites must be green before marking a PR ready.

### Linting

```bash
# Lint and auto-fix shared packages (packages/*/src/)
yarn lint
yarn lint:watch   # live, on save

# Lint the Next.js app
yarn workspace @mbari/lrauv-dash2 lint
```

---

## Code Style and Conventions

A few things to internalize early:

- **TypeScript everywhere.** All files are `.ts` or `.tsx`. Type all props, return values, hook signatures, and API shapes explicitly.
- **2-space indentation, single quotes, no semicolons.** The linter (ESLint + Prettier) will enforce this automatically.
- **Functional components only.** No class components. Use hooks (`useState`, `useCallback`, `useMemo`, `useContext`, etc.).
- **Import order:** React → third-party libraries → local modules. Group by blank lines.
- **Test file naming:** `ComponentName.test.tsx`. For `apps/lrauv-dash2`, new tests go in `apps/lrauv-dash2/jest/`. The Jest config also discovers tests under `components/` and `lib/` for existing legacy tests — do not move those without updating the config. For shared packages (`react-ui`, `api-client`, `utils`), place tests next to the source file.
- **Avoid obvious comments.** Comments should explain _why_, not _what_. Don't narrate the code.
- **Error handling:** use `try/catch` or the project's `tryCatch` helper from `@mbari/utils`.

---

## Branching and Pull Request Workflow

1. **Always branch off `develop`**, not `main`.

```bash
git checkout develop
git pull origin develop
git checkout -b feat/your-feature-name
```

2. **Commit messages** are conventional: `feat:`, `fix:`, `refactor:`, `chore:`, `docs:`, etc.

3. **Open a PR against `develop`**.

4. **All PRs need Emme's review and approval before merge.** Do not merge your own PR. Ping Emme when it's ready for review — she'll take a look and may have feedback or want to discuss the change before it goes in.

5. **Before requesting human review, add Copilot to the Reviewers list** (top right of the PR page). Address any Copilot comments yourself first, then request human review from Emme.

6. Deployment is automatic:
   - Merges to `develop` → staging environment (automatic via Watchtower)
   - Merges to `main` → production (manual deploy step)

---

## Who to Ask

| Person       | Role                              | Best for                                                                                 |
| ------------ | --------------------------------- | ---------------------------------------------------------------------------------------- |
| **Emme**     | Dash5 lead — your primary contact | Code reviews, architecture decisions, PR merges, "is this the right approach?" questions |
| **Brian K.** | LRAUV team lead (@heavyB)         | Operational decisions, feature direction, what matters most to vehicle operators         |
| **Quinn**    | LRAUV software engineering lead   | Operational context, sim setup, vehicle-specific behavior                                |
| **Karen**    | Original Dash5 lead               | Background on past decisions, PR history, "why was this built this way?" questions       |
| **Zack**     | Contributor, past PR reviewer     | Has reviewed most recent PRs; good for "what did we do in PR #X?" questions              |

Don't hesitate to ask questions early and often. The codebase has some accumulated complexity and the team would rather answer a question upfront than have you go down a wrong path for a day.

---

_Last updated: December 2026_

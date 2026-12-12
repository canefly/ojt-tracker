# OJT Tracker

A small web app for a group of OJT interns to log real attendance and see how those hours land on an
8-hour-per-day time record. You enter only your real IN and OUT; the app works out the record hours, where
the extra hours go, and your progress toward the target.

> Recording hours on a day other than the one you worked is only appropriate if your office and school have
> agreed to it. Ask your HR or OJT coordinator first. This app is not an official record.

## Features

- Clock in and out, with day statuses (absent, suspension, holiday), notes and photos
- Calendar showing both the real record and the "paper" record
- Groups with invite links, target hours, progress rings and a leaderboard
- Group admin tools: clock in together, add past days, activity log
- Full edit history, with reasons required for large changes
- [MCP server](docs/ai-apps.md): chat with your time card from Claude or another AI app, with the same sign-in and roles
- Estimated last day, Philippine holidays, Excel/JSON/photo export, daily backups

## Stack

React, Vite, TypeScript and Tailwind on the front; Node, Express and SQLite on the back; one Docker container.
Dates and times use `Asia/Manila`.

## Run it

With Docker:

```sh
mkdir -p data backups
docker compose up -d --build
```

Open <http://localhost:8030>. The first account created on a fresh database becomes the super admin.
On Linux, `data/` and `backups/` must be writable by uid 1000.

For development (Node 24), in two terminals:

```sh
cd server && npm install && PORT=8031 npm run dev
```

```sh
cd web && npm install && npm run dev
```

In PowerShell, set the port with `$env:PORT=8031; npm run dev`. Run tests with `npm test` in `server/`.

## Docs

See [docs/](docs/README.md): features, hours engine, settings, data model and deployment.

## License

[MIT](LICENSE)

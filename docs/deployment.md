# Deployment

The app runs as one Docker container, `ojt`. The server only needs Docker; Node is not required on the host.
If `data/` and `backups/` do not exist yet, create them first so uid 1000 can write to them.

## Container

Multi-stage build (`Dockerfile`): build the React app, build the server (with python3/make/g++ so
`better-sqlite3` can compile), then a slim runtime image running as `node` (uid 1000).
The Node API also serves the built frontend.

- `restart: unless-stopped`, bound to **`127.0.0.1:8030`** only, with a health check on `/api/health`
- `./data` → `/data`, `./backups` → `/backups`
- The first account created on a fresh database becomes super admin.

## Deploying updates

Put your server in a `.deploy.env` file next to `deploy.sh` (it is not committed):

```
HOST=user@your-server
DIR=/home/user/apps/ojt
```

Then, from the dev machine (Git Bash on Windows):

```
./deploy.sh
```

It copies the source over SSH and runs `docker compose up -d --build`. `data/` and `backups/` on the server are
never touched. Database migrations run on startup, and a backup is taken first if the database already exists.

## HTTPS

The container listens on `127.0.0.1:8030`. Put a reverse proxy or a tunnel (nginx, Caddy, Cloudflare Tunnel) in front
of it that handles HTTPS. The login cookie is marked `Secure` in production.

## Backups

- Run **inside the container** every day at 02:00 (Manila): SQLite online backup plus a tar of `uploads/`,
  written to `backups/`. The newest **14** are kept. (`BACKUP_TIME` and `BACKUP_KEEP` in `docker-compose.yml`.)
- The super admin can run one and download any from the Admin page.
- **Restore:** `docker compose down`, unpack a backup (`ojt.sqlite` → `data/ojt.sqlite`, `uploads/` →
  `data/uploads/`), delete any `data/ojt.sqlite-wal` and `-shm`, then `docker compose up -d`.

## Admin commands

```
cd /path/to/ojt
docker compose exec ojt node dist/cli.js make-super-admin <username>
docker compose exec ojt node dist/cli.js reset-code <username>
docker compose exec ojt node dist/cli.js backup-now
docker compose logs -f
```

## Holidays

Philippine public holidays load from `date.nager.at` on startup and then weekly (this year and next), cached in
the database. If the API is down, the cached list is used. Special days and suspensions are added in the app.

import cookieParser from 'cookie-parser';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { db, migrate, UPLOAD_DIR } from './db.js';
import { loadUser, requireUser } from './auth.js';
import { errorHandler, HttpError } from './common.js';
import { runBackup, scheduleBackups } from './backup.js';
import { scheduleHolidays } from './holidays.js';
import { account } from './routes/account.js';
import { admin } from './routes/admin.js';
import { exporter } from './routes/export.js';
import { groups } from './routes/groups.js';
import { bulk } from './routes/bulk.js';
import { activity } from './routes/activity.js';
import { links } from './routes/links.js';
import { logs } from './routes/logs.js';
import { bank } from './routes/bank.js';
import { checks } from './routes/checks.js';
import { oauth } from './ai/oauth.js';
import { mcpHandler } from './ai/mcp.js';

// Take a backup before migrating an existing database.
let preMigrate = false;
migrate(() => { preMigrate = true; });
if (preMigrate) await runBackup('pre-migrate');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 'loopback');
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());
app.use(loadUser);

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  next();
});

// Blocks cross-site form posts: every mutating API call must be JSON or a multipart upload from our own page.
app.use('/api', (req, _res, next) => {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && req.get('x-ojt') !== '1') {
    return next(new HttpError(400, 'Missing request header'));
  }
  next();
});

// AI apps (some run in a browser) sign in with bearer tokens, never cookies, so any origin may call these.
app.use(['/mcp', '/oauth/register', '/oauth/token', '/oauth/revoke', '/.well-known'], (req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'authorization, content-type, mcp-protocol-version, mcp-session-id');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Expose-Headers', 'www-authenticate, mcp-session-id');
  if (req.method === 'OPTIONS') return res.status(204).end();
  next();
});
app.all('/mcp', mcpHandler);
app.use(oauth);

app.get('/api/health', (_req, res) => { db.prepare('SELECT 1').get(); res.json({ ok: true }); });
app.use('/api', account, links, activity, logs, bank, groups, bulk, exporter, admin, checks);
app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Not found')));

// Avatars are visible to anyone signed in.
app.use('/uploads/avatars', requireUser, express.static(path.join(UPLOAD_DIR, 'avatars'), { maxAge: '7d', immutable: true }));

// The built React app.
const web = path.resolve(process.env.WEB_DIR ?? '../web/dist');
if (fs.existsSync(web)) {
  app.use(express.static(web, { index: false, maxAge: '1h' }));
  app.get(/^\/(?!api|uploads).*/, (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(web, 'index.html'));
  });
}

app.use(errorHandler);

const port = Number(process.env.PORT ?? 8030);
app.listen(port, process.env.HOST ?? '127.0.0.1', (err?: Error) => {
  if (err) { console.error(err); process.exit(1); }
  console.log(`ojt listening on :${port}`);
});

if (process.env.NODE_ENV === 'production' || process.env.SCHEDULE === '1') {
  scheduleBackups();
  scheduleHolidays();
}

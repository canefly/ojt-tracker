// Nightly backups: SQLite online backup + uploads, as a .tar.gz in BACKUP_DIR. Keeps the newest BACKUP_KEEP.
import { TarArchive } from 'archiver';
import fs from 'node:fs';
import path from 'node:path';
import { BACKUP_DIR, DATA_DIR, db, UPLOAD_DIR } from './db.js';
import { nowTimeManila, todayManila } from './time.js';

const KEEP = Number(process.env.BACKUP_KEEP ?? 14);
const HOUR = process.env.BACKUP_TIME ?? '02:00';

export function listBackups() {
  return fs.readdirSync(BACKUP_DIR).filter((f) => /^ojt-.*\.tar\.gz$/.test(f)).sort().reverse()
    .map((f) => ({ name: f, bytes: fs.statSync(path.join(BACKUP_DIR, f)).size }));
}

export async function runBackup(label = '') {
  const stamp = `${todayManila()}-${nowTimeManila().replace(':', '')}${label ? '-' + label : ''}`;
  const tmpDb = path.join(DATA_DIR, `backup-${stamp}.sqlite`);
  await db.backup(tmpDb);
  const out = path.join(BACKUP_DIR, `ojt-${stamp}.tar.gz`);
  try {
    await new Promise<void>((resolve, reject) => {
      const stream = fs.createWriteStream(out);
      const a = new TarArchive({ gzip: true });
      stream.on('close', () => resolve());
      a.on('error', reject);
      a.pipe(stream);
      a.file(tmpDb, { name: 'ojt.sqlite' });
      a.directory(UPLOAD_DIR, 'uploads');
      a.finalize();
    });
  } finally {
    fs.rmSync(tmpDb, { force: true });
  }
  for (const old of listBackups().slice(KEEP)) fs.rmSync(path.join(BACKUP_DIR, old.name), { force: true });
  db.prepare("INSERT INTO meta (key, value) VALUES ('last_backup_date', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(todayManila());
  return path.basename(out);
}

export function scheduleBackups() {
  setInterval(() => {
    const last = db.prepare("SELECT value FROM meta WHERE key = 'last_backup_date'").get() as { value: string } | undefined;
    if (nowTimeManila() >= HOUR && last?.value !== todayManila()) {
      runBackup().then((f) => console.log('backup written', f)).catch((e) => console.error('backup failed', e));
    }
  }, 60_000).unref();
}

// Philippine public holidays from Nager.Date, cached in calendar_events. If the API is down, the cache is used.
import { db } from './db.js';
import { getSystem } from './settings.js';
import { todayManila } from './time.js';

interface NagerHoliday { date: string; localName: string; name: string }

export async function refreshHolidays() {
  const country = getSystem().holiday_country;
  const year = Number(todayManila().slice(0, 4));
  let added = 0;
  for (const y of [year, year + 1]) {
    const r = await fetch(`https://date.nager.at/api/v3/PublicHolidays/${y}/${country}`, { signal: AbortSignal.timeout(15_000) });
    if (r.status === 204 || r.status === 404) continue;
    if (!r.ok) throw new Error(`Holiday API returned ${r.status}`);
    const list = (await r.json()) as NagerHoliday[];
    const ins = db.prepare(`INSERT INTO calendar_events (date, type, name, scope, source, external_key)
      VALUES (?, 'holiday', ?, 'global', 'api', ?) ON CONFLICT(external_key) DO NOTHING`);
    db.transaction(() => {
      for (const h of list) added += ins.run(h.date, h.name, `nager:${country}:${h.date}:${h.name}`).changes;
    })();
  }
  db.prepare("INSERT INTO meta (key, value) VALUES ('holidays_refreshed_at', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(new Date().toISOString());
  return { added };
}

/** Refresh on start and then weekly. Failures are logged and retried on the next tick. */
export function scheduleHolidays() {
  const tick = () => {
    const last = db.prepare("SELECT value FROM meta WHERE key = 'holidays_refreshed_at'").get() as { value: string } | undefined;
    if (last && Date.now() - Date.parse(last.value) < 7 * 86400_000) return;
    refreshHolidays().then((r) => console.log(`holidays refreshed, ${r.added} new`)).catch((e) => console.warn('holiday refresh failed:', e.message));
  };
  tick();
  setInterval(tick, 6 * 3600_000).unref();
}

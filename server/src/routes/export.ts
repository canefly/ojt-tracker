// Per-user export: Excel (real + paper), photos zip, full JSON.
import { TarArchive, ZipArchive } from 'archiver';
import ExcelJS from 'exceljs';
import { Router } from 'express';
import path from 'node:path';
import { db, UPLOAD_DIR } from '../db.js';
import { requireActive } from '../auth.js';
import { recordFor } from '../record.js';
import { addDays, todayManila } from '../time.js';

export const exporter = Router();
exporter.use('/export', requireActive);

const STATUS_LABEL: Record<string, string> = {
  onsite: 'Onsite', absent: 'Absent', class_suspension: 'Class suspension', storm_suspension: 'Storm suspension', holiday: 'Holiday',
};
const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const hrs = (min: number) => Math.round((min / 60) * 100) / 100;

exporter.get('/export/xlsx', async (req, res) => {
  const u = req.user!;
  const rec = recordFor(u);
  const notes = new Map((db.prepare('SELECT date, body FROM notes WHERE user_id = ?').all(u.id) as { date: string; body: string }[]).map((n) => [n.date, n.body]));
  const events = new Map(rec.events.map((e) => [e.date, e.name]));
  const dates = [...Object.keys(rec.days), ...rec.logs.map((l) => l.date)].sort();
  const today = todayManila();
  const first = u.ojt_start_date ?? dates[0] ?? today;
  const last = [dates.at(-1) ?? today, today].sort().at(-1)!;

  const wb = new ExcelJS.Workbook();
  wb.creator = 'OJT Tracker';
  const summary = wb.addWorksheet('Summary');
  summary.addRows([
    ['Name', u.display_name], ['Username', u.username], ['Workplace', u.workplace],
    ['OJT start', u.ojt_start_date ?? ''], ['OJT end', u.ojt_end_date ?? ''],
    ['Hours completed', hrs(rec.completedMin)], ['Extra hours still to land on paper', hrs(rec.bankedMin)], ['Banked hours not placed yet', hrs(rec.bank.leftMin)],
    ['Exported', new Date().toISOString()],
  ]);
  summary.getColumn(1).width = 26; summary.getColumn(2).width = 30;

  let sheet: ExcelJS.Worksheet | null = null;
  let month = '';
  for (let d = first; d <= last; d = addDays(d, 1)) {
    if (d.slice(0, 7) !== month) {
      month = d.slice(0, 7);
      sheet = wb.addWorksheet(month);
      sheet.columns = [
        { header: 'Date', width: 12 }, { header: 'Day', width: 6 }, { header: 'Status', width: 18 },
        { header: 'Real IN', width: 9 }, { header: 'Real OUT', width: 9 }, { header: 'Worked (h)', width: 11 },
        { header: 'Paper IN', width: 9 }, { header: 'Paper OUT', width: 10 }, { header: 'Paper (h)', width: 10 },
        { header: 'Spill', width: 28 }, { header: 'Event', width: 22 }, { header: 'Note', width: 50 },
      ];
      sheet.getRow(1).font = { bold: true };
    }
    const log = rec.logs.find((l) => l.date === d);
    const p = rec.days[d];
    const spill = p?.kind === 'spill'
      ? `from ${p.spillFrom.map((s) => s.date).join(', ')}${p.projected ? ' (projected)' : ''}`
      : p?.spillTo.length ? `to ${p.spillTo.map((s) => `${s.date} (${hrs(s.min)}h)`).join(', ')}` : '';
    sheet!.addRow([
      d, DAY[new Date(d + 'T00:00:00Z').getUTCDay()], log ? STATUS_LABEL[log.status] : p?.kind === 'spill' ? 'Spill day' : '',
      log?.real_in ?? '', log?.real_out ?? '', p?.kind === 'onsite' ? hrs(p.workedMin) : '',
      p?.paperIn ?? '', p?.paperOut ?? '', p ? hrs(p.paperMin) : '', spill, events.get(d) ?? '', notes.get(d) ?? '',
    ]);
  }

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="ojt-${u.username}-${today}.xlsx"`);
  await wb.xlsx.write(res);
  res.end();
});

exporter.get('/export/photos.zip', (req, res) => {
  const u = req.user!;
  const photos = db.prepare('SELECT id, date, path FROM photos WHERE user_id = ? AND deleted_at IS NULL ORDER BY date, id').all(u.id) as { id: number; date: string; path: string }[];
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="ojt-photos-${u.username}.zip"`);
  const a = new ZipArchive({ store: true });
  a.on('error', (e: Error) => { console.error(e); res.destroy(); });
  a.pipe(res);
  for (const p of photos) a.file(path.join(UPLOAD_DIR, p.path), { name: `${p.date}/${p.id}.webp` });
  a.finalize();
});

exporter.get('/export/json', (req, res) => {
  const u = req.user!;
  const rec = recordFor(u);
  const { password_hash: _ph, ...profile } = db.prepare('SELECT * FROM users WHERE id = ?').get(u.id) as Record<string, unknown>;
  res.setHeader('Content-Disposition', `attachment; filename="ojt-${u.username}.json"`);
  res.json({
    exportedAt: new Date().toISOString(),
    profile,
    logs: rec.logs,
    paperRecord: rec.days,
    totals: { completedMin: rec.completedMin, bankedMin: rec.bankedMin, unplacedMin: rec.unplacedMin, bank: rec.bank },
    notes: db.prepare('SELECT date, body, updated_at FROM notes WHERE user_id = ?').all(u.id),
    photos: db.prepare('SELECT id, date, width, height, created_at FROM photos WHERE user_id = ? AND deleted_at IS NULL').all(u.id),
    groups: db.prepare('SELECT g.id, g.name, m.role, m.joined_at FROM group_members m JOIN groups g ON g.id = m.group_id WHERE m.user_id = ?').all(u.id),
    editHistory: db.prepare('SELECT at, actor_id, entity, entity_id, action, before_json, after_json, reason, is_correction FROM audit_log WHERE target_user_id = ? ORDER BY id').all(u.id),
  });
});

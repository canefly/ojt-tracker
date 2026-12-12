// Discord-style invite links: anyone with the link can join the group (after signing up or logging in).
// Mounted before the routers that require login, because the preview is public.
import { Router } from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import { db } from '../db.js';
import { requireActive } from '../auth.js';
import { audit, bad, groupRole, idParam, notFound, notify, parse, publicUser } from '../common.js';
import { getGroup, requireAdmin } from './groups.js';

export const links = Router();

interface LinkRow {
  id: number; group_id: number; code: string; created_by: number; created_at: string;
  expires_at: string | null; max_uses: number | null; uses: number; revoked_at: string | null;
}

const ALPHABET = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newCode = () => Array.from(crypto.randomBytes(8), (b) => ALPHABET[b % ALPHABET.length]).join('');

function whyInvalid(l: LinkRow | undefined): string | null {
  if (!l) return "This invite link doesn't exist. Check it was copied in full.";
  if (l.revoked_at) return 'This invite link was turned off.';
  if (l.expires_at && l.expires_at < new Date().toISOString()) return 'This invite link has expired.';
  if (l.max_uses != null && l.uses >= l.max_uses) return 'This invite link has been used up.';
  return null;
}

const linkJson = (l: LinkRow & { creator?: string }) => ({
  id: l.id, code: l.code, createdAt: l.created_at, expiresAt: l.expires_at, maxUses: l.max_uses, uses: l.uses,
  createdBy: l.creator ?? null, valid: !whyInvalid(l),
});

links.get('/groups/:id/links', requireActive, (req, res) => {
  const g = getGroup(idParam(req.params.id));
  requireAdmin(req.user!, g);
  const rows = db.prepare(`SELECT l.*, u.display_name AS creator FROM group_invite_links l JOIN users u ON u.id = l.created_by
    WHERE l.group_id = ? AND l.revoked_at IS NULL ORDER BY l.id DESC`).all(g.id) as (LinkRow & { creator: string })[];
  res.json(rows.filter((l) => !whyInvalid(l)).map(linkJson));
});

links.post('/groups/:id/links', requireActive, (req, res) => {
  const u = req.user!;
  const g = getGroup(idParam(req.params.id));
  requireAdmin(u, g);
  const body = parse(z.object({
    expiresInDays: z.number().int().min(1).max(365).nullable().default(7),
    maxUses: z.number().int().min(1).max(1000).nullable().default(null),
  }), req.body ?? {});
  const expires = body.expiresInDays ? new Date(Date.now() + body.expiresInDays * 86400_000).toISOString() : null;
  const code = newCode();
  const r = db.prepare('INSERT INTO group_invite_links (group_id, code, created_by, expires_at, max_uses) VALUES (?, ?, ?, ?, ?)')
    .run(g.id, code, u.id, expires, body.maxUses);
  audit({ actorId: u.id, targetUserId: null, entity: 'invite_link', entityId: Number(r.lastInsertRowid), action: 'create', after: { groupId: g.id, expires, maxUses: body.maxUses } });
  res.json(linkJson(db.prepare('SELECT * FROM group_invite_links WHERE id = ?').get(r.lastInsertRowid) as LinkRow));
});

links.delete('/groups/:id/links/:linkId', requireActive, (req, res) => {
  const g = getGroup(idParam(req.params.id));
  requireAdmin(req.user!, g);
  const id = idParam(req.params.linkId);
  const r = db.prepare('UPDATE group_invite_links SET revoked_at = ? WHERE id = ? AND group_id = ? AND revoked_at IS NULL').run(new Date().toISOString(), id, g.id);
  if (!r.changes) throw notFound('Link not found');
  audit({ actorId: req.user!.id, targetUserId: null, entity: 'invite_link', entityId: id, action: 'delete' });
  res.json({ ok: true });
});

/** Public preview: what group this link is for. Works logged out. */
links.get('/join/:code', (req, res) => {
  const l = db.prepare('SELECT * FROM group_invite_links WHERE code = ?').get(String(req.params.code)) as LinkRow | undefined;
  const why = whyInvalid(l);
  if (why) return res.json({ valid: false, why });
  const g = getGroup(l!.group_id);
  const members = (db.prepare('SELECT COUNT(*) AS n FROM group_members WHERE group_id = ?').get(g.id) as { n: number }).n;
  const by = db.prepare('SELECT display_name FROM users WHERE id = ?').get(l!.created_by) as { display_name: string } | undefined;
  res.json({
    valid: true,
    group: { id: g.id, name: g.name, targetMin: Math.round(g.target_hours * 60), memberCount: members },
    invitedBy: by?.display_name ?? null,
    alreadyMember: req.user ? !!groupRole(g.id, req.user.id) : false,
  });
});

links.post('/join/:code', requireActive, (req, res) => {
  const u = req.user!;
  const l = db.prepare('SELECT * FROM group_invite_links WHERE code = ?').get(String(req.params.code)) as LinkRow | undefined;
  const why = whyInvalid(l);
  if (why) throw bad(why);
  const g = getGroup(l!.group_id);
  if (groupRole(g.id, u.id)) return res.json({ groupId: g.id, alreadyMember: true });
  db.transaction(() => {
    db.prepare("INSERT INTO group_members (group_id, user_id, role) VALUES (?, ?, 'member')").run(g.id, u.id);
    db.prepare('UPDATE group_invite_links SET uses = uses + 1 WHERE id = ?').run(l!.id);
    db.prepare("UPDATE group_invites SET status = 'accepted', answered_at = ? WHERE group_id = ? AND user_id = ? AND status = 'pending'").run(new Date().toISOString(), g.id, u.id);
    if (!u.main_group_id) db.prepare('UPDATE users SET main_group_id = ? WHERE id = ?').run(g.id, u.id);
    audit({ actorId: u.id, targetUserId: u.id, entity: 'group_member', entityId: `${g.id}:${u.id}`, action: 'create', after: { role: 'member', via: 'invite_link', linkId: l!.id } });
  })();
  if (l!.created_by !== u.id) notify(l!.created_by, 'invite_accepted', { group: { id: g.id, name: g.name }, by: publicUser(u), via: 'link' });
  res.json({ groupId: g.id, alreadyMember: false });
});

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import sharp from 'sharp';
import { UPLOAD_DIR } from './db.js';
import { bad } from './common.js';

export const upload = (maxMb: number) => multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: maxMb * 1024 * 1024, files: 1 },
});

/** Re-encodes any image to WebP (strips metadata like GPS), saves it, returns its path relative to UPLOAD_DIR. */
export async function saveImage(buf: Buffer | undefined, dir: string, maxDim: number, square = false) {
  if (!buf) throw bad('No image uploaded');
  let img = sharp(buf, { failOn: 'error' }).rotate();
  img = square ? img.resize(maxDim, maxDim, { fit: 'cover' }) : img.resize(maxDim, maxDim, { fit: 'inside', withoutEnlargement: true });
  let out: { data: Buffer; info: { width: number; height: number } };
  try {
    out = await img.webp({ quality: 82 }).toBuffer({ resolveWithObject: true });
  } catch {
    throw bad('That file is not an image we can read');
  }
  const rel = path.posix.join(dir, crypto.randomBytes(12).toString('hex') + '.webp');
  const abs = path.join(UPLOAD_DIR, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, out.data);
  return { rel, width: out.info.width, height: out.info.height, bytes: out.data.length };
}

export function removeUpload(rel: string | null) {
  if (!rel) return;
  fs.rm(path.join(UPLOAD_DIR, rel), { force: true }, () => {});
}

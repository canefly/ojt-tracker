// Profile photo picker: choose, drag to position, zoom, then upload a square JPEG.
// Decoding happens in the browser, so phone formats (like iPhone HEIC) work and big photos upload fast.
import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { Button, ErrorText, Sheet } from './ui';

const VIEW = 280; // crop circle size on screen, px
const OUT = 512; // uploaded image size, px

/** Decode any image the browser can show. Respects EXIF rotation. */
async function decode(file: File): Promise<ImageBitmap | HTMLImageElement> {
  try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { /* fall back */ }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally { URL.revokeObjectURL(url); }
}

const dims = (img: ImageBitmap | HTMLImageElement) =>
  'naturalWidth' in img ? { w: img.naturalWidth, h: img.naturalHeight } : { w: img.width, h: img.height };

/** Shrinks a photo to fit maxDim and re-encodes it as JPEG. Falls back to the original file if the browser can't read it. */
export async function shrinkPhoto(file: File, maxDim = 2000): Promise<File> {
  try {
    const img = await decode(file);
    const { w, h } = dims(img);
    const s = Math.min(1, maxDim / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.round(w * s); c.height = Math.round(h * s);
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.88));
    return blob ? new File([blob], 'photo.jpg', { type: 'image/jpeg' }) : file;
  } catch { return file; }
}

export function PhotoCrop({ file, onCancel, onSave }: { file: File | null; onCancel: () => void; onSave: (out: File) => Promise<void> }) {
  const [img, setImg] = useState<ImageBitmap | HTMLImageElement | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pos, setPos] = useState({ x: 0, y: 0 }); // image center offset from circle center, screen px
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ id: number; x: number; y: number; px: number; py: number } | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d: number; z: number } | null>(null);

  useEffect(() => {
    setImg(null); setErr(null); setZoom(1); setPos({ x: 0, y: 0 });
    if (!file) return;
    decode(file).then(setImg, () => setErr("This phone or browser can't open that file. Try a JPG or PNG, or take a screenshot of the photo and use that."));
  }, [file]);

  // Scale so the image covers the circle at zoom 1.
  const base = img ? VIEW / Math.min(dims(img).w, dims(img).h) : 1;
  const scale = base * zoom;
  const clamp = (p: { x: number; y: number }, z = zoom) => {
    if (!img) return p;
    const { w, h } = dims(img);
    const mx = Math.max(0, (w * base * z - VIEW) / 2), my = Math.max(0, (h * base * z - VIEW) / 2);
    return { x: Math.max(-mx, Math.min(mx, p.x)), y: Math.max(-my, Math.min(my, p.y)) };
  };

  useEffect(() => {
    const c = canvas.current;
    if (!c || !img) return;
    const dpr = devicePixelRatio || 1;
    c.width = VIEW * dpr; c.height = VIEW * dpr;
    const ctx = c.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, VIEW, VIEW);
    const { w, h } = dims(img);
    ctx.drawImage(img, VIEW / 2 + pos.x - (w * scale) / 2, VIEW / 2 + pos.y - (h * scale) / 2, w * scale, h * scale);
  }, [img, pos, scale]);

  const setZoomKeep = (z: number) => { const nz = Math.max(1, Math.min(4, z)); setZoom(nz); setPos((p) => clamp(p, nz)); };

  const down = (e: RPointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      pinch.current = { d: Math.hypot(a.x - b.x, a.y - b.y), z: zoom };
      drag.current = null;
    } else drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, px: pos.x, py: pos.y };
  };
  const move = (e: RPointerEvent<HTMLCanvasElement>) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch.current && pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      setZoomKeep(pinch.current.z * (Math.hypot(a.x - b.x, a.y - b.y) / pinch.current.d));
    } else if (drag.current?.id === e.pointerId) {
      const d = drag.current;
      setPos(clamp({ x: d.px + e.clientX - d.x, y: d.py + e.clientY - d.y }));
    }
  };
  const up = (e: RPointerEvent<HTMLCanvasElement>) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
    if (drag.current?.id === e.pointerId) drag.current = null;
  };

  const save = async () => {
    if (!img) return;
    setBusy(true); setErr(null);
    try {
      const c = document.createElement('canvas');
      c.width = c.height = OUT;
      const ctx = c.getContext('2d')!;
      const k = OUT / VIEW;
      const { w, h } = dims(img);
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, OUT, OUT);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, (VIEW / 2 + pos.x - (w * scale) / 2) * k, (VIEW / 2 + pos.y - (h * scale) / 2) * k, w * scale * k, h * scale * k);
      const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.9));
      if (!blob) throw new Error("Couldn't prepare the photo. Try another one.");
      await onSave(new File([blob], 'avatar.jpg', { type: 'image/jpeg' }));
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  };

  return (
    <Sheet open={!!file} onClose={onCancel} title="Position your photo">
      <div className="flex flex-col items-center">
        <div className="relative rounded-full overflow-hidden bg-line touch-none select-none" style={{ width: VIEW, height: VIEW }}>
          {img
            ? <canvas ref={canvas} style={{ width: VIEW, height: VIEW }} className="cursor-grab active:cursor-grabbing"
                onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
                onWheel={(e) => setZoomKeep(zoom * (e.deltaY < 0 ? 1.08 : 1 / 1.08))}
                aria-label="Photo preview. Drag to move it." role="img" />
            : !err && <div className="absolute inset-0 grid place-items-center text-ink-soft text-sm">Opening photo…</div>}
          <div aria-hidden className="pointer-events-none absolute inset-0 rounded-full ring-2 ring-inset ring-white/70" />
        </div>
        {img && <p className="text-sm text-ink-soft mt-3">Drag to move. Pinch or use the slider to zoom.</p>}
        {img && (
          <label className="flex items-center gap-3 w-full max-w-[280px] mt-3">
            <span className="text-sm font-semibold">Zoom</span>
            <input type="range" min={1} max={4} step={0.01} value={zoom} onChange={(e) => setZoomKeep(Number(e.target.value))} className="flex-1 accent-[var(--color-stamp)]" />
          </label>
        )}
        <div className="w-full"><ErrorText error={err} /></div>
        <div className="grid grid-cols-2 gap-2 w-full mt-4">
          <Button kind="ghost" onClick={onCancel}>Cancel</Button>
          <Button kind="primary" onClick={save} disabled={!img || busy}>{busy ? 'Saving…' : 'Save photo'}</Button>
        </div>
      </div>
    </Sheet>
  );
}

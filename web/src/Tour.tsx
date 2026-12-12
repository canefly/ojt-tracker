// Guided tours: a spotlight on one element at a time with an arrow tooltip.
// A tour opens by itself once per browser session until the user ticks "Don't show again" (saved to their account).
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { api, type Me } from './api';
import { useAuth } from './auth';

export interface TourStep { target?: string; title: string; body: ReactNode }
export interface TourDef { id: string; steps: TourStep[] }

interface Ctx { start: (t: TourDef) => void }
const TourCtx = createContext<Ctx>({ start: () => {} });
export const useTour = () => useContext(TourCtx);

const seenKey = (id: string) => `ojt-tour-seen-${id}`;

/** First element with this data-tour that is actually visible (mobile and desktop navs both exist). */
function findVisible(target: string) {
  return [...document.querySelectorAll(`[data-tour="${target}"]`)].find((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; }) ?? null;
}

/** Auto-starts a tour on this page unless the user turned it off or already saw it this session. */
export function useAutoTour(tour: TourDef, ready: boolean) {
  const { me } = useAuth();
  const { start } = useTour();
  useEffect(() => {
    if (!ready || !me || me.ui?.toursDone?.includes(tour.id)) return;
    if (sessionStorage.getItem(seenKey(tour.id))) return;
    const t = setTimeout(() => start(tour), 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, me?.id, tour.id]);
}

export function TourProvider({ children }: { children: ReactNode }) {
  const [tour, setTour] = useState<TourDef | null>(null);
  const start = useCallback((t: TourDef) => {
    // Only keep steps whose element is on screen right now (admin-only buttons, etc.).
    const steps = t.steps.filter((s) => !s.target || findVisible(s.target));
    if (steps.length) setTour({ ...t, steps });
  }, []);
  return (
    <TourCtx.Provider value={{ start }}>
      {children}
      {tour && <TourOverlay tour={tour} onClose={() => setTour(null)} />}
    </TourCtx.Provider>
  );
}

type Rect = { top: number; left: number; width: number; height: number };
const PAD = 6;

function TourOverlay({ tour, onClose }: { tour: TourDef; onClose: () => void }) {
  const { setMe } = useAuth();
  const [i, setI] = useState(0);
  const [rect, setRect] = useState<Rect | null>(null);
  const [dontShow, setDontShow] = useState(false);
  const [vp, setVp] = useState({ w: innerWidth, h: innerHeight });
  const tipRef = useRef<HTMLDivElement>(null);
  const [tipH, setTipH] = useState(0);
  const step = tour.steps[i];
  const last = i === tour.steps.length - 1;

  const measure = useCallback(() => {
    setVp({ w: innerWidth, h: innerHeight });
    const el = step.target ? findVisible(step.target) : null;
    if (!el) { setRect(null); return; }
    const r = el.getBoundingClientRect();
    setRect({ top: r.top - PAD, left: r.left - PAD, width: r.width + PAD * 2, height: r.height + PAD * 2 });
  }, [step.target]);

  useLayoutEffect(() => {
    const el = step.target ? findVisible(step.target) : null;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    // Pinned bars (header, bottom nav) are always on screen; scrolling to them just jolts the page.
    const pinned = (n: Element | null): boolean => !!n && (['fixed', 'sticky'].includes(getComputedStyle(n).position) || pinned(n.parentElement));
    if (el && !pinned(el)) el.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
    measure();
    const t = setTimeout(measure, 350); // after smooth scroll settles
    addEventListener('resize', measure);
    addEventListener('scroll', measure, true);
    return () => { clearTimeout(t); removeEventListener('resize', measure); removeEventListener('scroll', measure, true); };
  }, [step.target, measure]);

  useLayoutEffect(() => {
    const h = tipRef.current?.offsetHeight ?? 0;
    if (h && Math.abs(h - tipH) > 1) setTipH(h);
  });

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') finish();
      if (e.key === 'ArrowRight' && !last) setI(i + 1);
      if (e.key === 'ArrowLeft' && i > 0) setI(i - 1);
    };
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  });

  const finish = async () => {
    sessionStorage.setItem(seenKey(tour.id), '1');
    onClose();
    if (dontShow) setMe(await api.patch<Me>('/me/ui', { tourDone: tour.id }));
  };

  // Placement: below, above, left, right of the target, whichever fits first.
  // If none fit (a huge target on a small screen), pin to the bottom of the screen without an arrow.
  const vw = vp.w, vh = vp.h, M = 12, GAP = 14;
  let W = Math.min(340, vw - M * 2);
  const MIN_SIDE_W = 220;
  const H = tipH || 240;
  type Side = 'below' | 'above' | 'left' | 'right' | 'pinned';
  let side: Side = 'pinned';
  if (rect) {
    const bottom = rect.top + rect.height, right = rect.left + rect.width;
    if (vh - bottom >= H + GAP + M) side = 'below';
    else if (rect.top >= H + GAP + M) side = 'above';
    else if (rect.left - GAP - M >= MIN_SIDE_W) { side = 'left'; W = Math.min(W, rect.left - GAP - M); }
    else if (vw - right - GAP - M >= MIN_SIDE_W) { side = 'right'; W = Math.min(W, vw - right - GAP - M); }
  }
  const clampX = (x: number) => Math.max(M, Math.min(vw - W - M, x));
  const clampY = (y: number) => Math.max(M, Math.min(vh - H - M, y));
  let tipStyle: React.CSSProperties;
  let arrow: React.CSSProperties | null = null;
  if (!rect) tipStyle = { top: '50%', left: (vw - W) / 2, width: W, transform: 'translateY(-50%)' };
  else if (side === 'below' || side === 'above') {
    const x = clampX(rect.left + rect.width / 2 - W / 2);
    const ax = Math.max(18, Math.min(W - 18, rect.left + rect.width / 2 - x)) - 8;
    tipStyle = side === 'below' ? { top: rect.top + rect.height + GAP, left: x, width: W } : { bottom: vh - rect.top + GAP, left: x, width: W };
    arrow = side === 'below' ? { top: -7, left: ax } : { bottom: -7, left: ax };
  } else if (side === 'left' || side === 'right') {
    // Line the tip up with the top part of the target, which is what the step talks about.
    const y = clampY(Math.min(rect.top + 24, rect.top + rect.height / 2 - H / 2));
    const ay = Math.max(18, Math.min(H - 18, Math.max(rect.top, 0) + 40 - y)) - 8;
    tipStyle = side === 'left' ? { top: y, left: rect.left - GAP - W, width: W } : { top: y, left: rect.left + rect.width + GAP, width: W };
    arrow = side === 'left' ? { right: -7, top: ay } : { left: -7, top: ay };
  } else tipStyle = { bottom: M, left: (vw - W) / 2, width: W };

  return (
    <div className="fixed inset-0 z-[70]" role="dialog" aria-modal="true" aria-labelledby="tour-title">
      {rect
        ? <div className="fixed rounded-2xl pointer-events-none transition-all duration-200"
            style={{ ...rect, boxShadow: '0 0 0 9999px rgba(27,42,74,.62)', outline: '3px solid var(--color-real)' }} />
        : <div className="fixed inset-0 bg-ink/60" />}
      <div className="fixed inset-0" aria-hidden />
      <div ref={tipRef} className="fixed bg-paper rounded-2xl p-4 shadow-2xl" style={tipStyle}>
        {arrow && <span aria-hidden className="absolute size-4 bg-paper rotate-45" style={arrow} />}
        <p className="text-xs font-semibold text-stamp tnum">{i + 1} of {tour.steps.length}</p>
        <h2 id="tour-title" className="text-lg font-bold mt-0.5">{step.title}</h2>
        <div className="text-[15px] leading-relaxed mt-1">{step.body}</div>
        <label className="flex items-center gap-2 mt-3 text-sm text-ink-soft">
          <input type="checkbox" className="size-4 accent-[var(--color-stamp)]" checked={dontShow} onChange={(e) => setDontShow(e.target.checked)} />
          Don't show this again
        </label>
        <div className="flex items-center gap-2 mt-3">
          <button className="text-sm text-ink-soft underline underline-offset-4 mr-auto" onClick={finish}>{last ? 'Close' : 'Skip'}</button>
          {i > 0 && <button className="rounded-xl px-3 py-2 font-semibold border border-line bg-white" onClick={() => setI(i - 1)}>Back</button>}
          <button className="rounded-xl px-4 py-2 font-semibold bg-ink text-paper" autoFocus onClick={() => (last ? finish() : setI(i + 1))}>{last ? 'Got it' : 'Next'}</button>
        </div>
      </div>
    </div>
  );
}

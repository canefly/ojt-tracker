import { useMemo, useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { api, type RecordData } from '../api';
import { BankNote, DaySheet } from '../Day';
import { useAutoTour } from '../Tour';
import { CALENDAR_TOUR } from '../tours';
import { ErrorText, fmtH, fmtMonth, Loading, useAsync } from '../ui';

function monthDays(ym: string) {
  const [y, m] = ym.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1));
  const lead = (first.getUTCDay() + 6) % 7; // Monday-first
  const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells: (string | null)[] = Array(lead).fill(null);
  for (let d = 1; d <= count; d++) cells.push(`${ym}-${String(d).padStart(2, '0')}`);
  while (cells.length % 7) cells.push(null);
  return cells;
}
const shiftMonth = (ym: string, n: number) => {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
};

export function RecordCalendar({ userId, tour = false }: { userId: number | 'me'; tour?: boolean }) {
  const { data, error, reload } = useAsync(() => api.get<RecordData>(`/record/${userId}`), [userId]);
  useAutoTour(CALENDAR_TOUR, tour && !!data);
  const [params, setParams] = useSearchParams();
  const [month, setMonth] = useState<string | null>(null);
  const open = params.get('day');
  const ym = month ?? open?.slice(0, 7) ?? data?.today.slice(0, 7) ?? '';
  const cells = useMemo(() => (ym ? monthDays(ym) : []), [ym]);
  const eventsByDate = useMemo(() => {
    const m = new Map<string, RecordData['events']>();
    for (const e of data?.events ?? []) m.set(e.date, [...(m.get(e.date) ?? []), e]);
    return m;
  }, [data]);

  if (error) return <ErrorText error={error} />;
  if (!data) return <Loading />;

  const monthPaper = Object.values(data.days).filter((d) => d.date.startsWith(ym));
  const realMonth = monthPaper.reduce((s, d) => s + (d.kind === 'onsite' ? d.workedMin : 0), 0);
  const paperMonth = monthPaper.reduce((s, d) => s + d.paperMin, 0);
  const setDay = (d: string | null) => { const p = new URLSearchParams(params); if (d) p.set('day', d); else p.delete('day'); setParams(p, { replace: !d }); };

  return (
    <div>
      <div className="flex items-center justify-between mb-3">
        <button onClick={() => setMonth(shiftMonth(ym, -1))} className="size-10 rounded-full border border-line bg-white text-xl" aria-label="Previous month">‹</button>
        <h2 className="text-2xl font-bold">{fmtMonth(ym)}</h2>
        <button onClick={() => setMonth(shiftMonth(ym, 1))} className="size-10 rounded-full border border-line bg-white text-xl" aria-label="Next month">›</button>
      </div>
      <p className="text-sm text-ink-soft mb-3 text-center tnum">
        <span className="inline-block size-2.5 rounded-sm bg-real mr-1 align-middle" />Real {fmtH(realMonth)}
        <span className="inline-block size-2.5 rounded-sm stamp mx-1 ml-4 align-middle" />Paper {fmtH(paperMonth)}
      </p>

      {data.bank.leftMin > 0 && <div className="mb-3"><BankNote bank={data.bank} userId={userId} name={data.isSelf ? undefined : data.user.displayName} onChanged={reload} /></div>}

      <div className="grid grid-cols-7 gap-1 text-center text-xs font-semibold text-ink-soft mb-1">
        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <div key={d}>{d}</div>)}
      </div>
      <div data-tour="cal-grid" className="grid grid-cols-7 gap-1">
        {cells.map((d, i) => {
          if (!d) return <div key={i} />;
          const log = data.logs[d];
          const p = data.days[d];
          const ev = eventsByDate.get(d);
          const isToday = d === data.today;
          const off = log && log.status !== 'onsite';
          let cls = 'bg-white border-line';
          if (log?.status === 'onsite') cls = p?.open ? 'bg-live/15 border-live' : 'bg-real border-real';
          else if (p?.kind === 'spill') cls = `stamp bg-stamp-soft ${p.projected ? 'opacity-60' : ''}`;
          else if (off) cls = 'bg-line/60 border-line';
          else if (ev) cls = 'bg-sky/10 border-sky/30';
          return (
            <button key={d} onClick={() => setDay(d)} data-tour={isToday ? 'cal-today' : undefined}
              className={`relative aspect-[4/5] sm:aspect-square rounded-xl border p-1 text-left flex flex-col ${cls} ${isToday ? 'ring-2 ring-ink ring-offset-1' : ''}`}
              aria-label={`${d}${log ? ', ' + log.status : ''}${p ? `, ${fmtH(p.paperMin)} on paper` : ''}`}>
              <span className="text-sm font-semibold tnum">{Number(d.slice(8))}</span>
              <span className="mt-auto text-[11px] leading-tight tnum font-semibold truncate">
                {log?.status === 'onsite' ? (p?.open ? 'in' : fmtH(p?.workedMin ?? 0))
                  : p?.kind === 'spill' ? `+${fmtH(p.paperMin)}`
                  : off ? { absent: 'absent', class_suspension: 'no class', storm_suspension: 'storm', holiday: 'holiday' }[log.status]
                  : ev ? ev[0].name : ''}
              </span>
              {data.extras[d] && <span className="absolute top-1 right-1 size-1.5 rounded-full bg-stamp" aria-hidden />}
            </button>
          );
        })}
      </div>

      <div data-tour="cal-legend" className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-soft">
        <span><span className="inline-block size-3 rounded bg-real align-middle mr-1" />Onsite (real hours)</span>
        <span><span className="inline-block size-3 rounded stamp bg-stamp-soft align-middle mr-1" />Extra hours on paper</span>
        <span><span className="inline-block size-3 rounded bg-sky/20 align-middle mr-1" />Holiday or suspension</span>
        {data.isSelf && <span><span className="inline-block size-2 rounded-full bg-stamp align-middle mr-1" />Has notes or photos</span>}
      </div>

      {open && (
        <DaySheet open onClose={() => setDay(null)} date={open} userId={userId} isSelf={data.isSelf} canEdit today={data.today}
          log={data.logs[open]} paper={data.days[open]} events={eventsByDate.get(open) ?? []} bank={data.bank} onChanged={reload} />
      )}
    </div>
  );
}

export function CalendarPage() {
  return (
    <div>
      <h1 className="text-3xl font-extrabold mb-4">Calendar</h1>
      <RecordCalendar userId="me" tour />
    </div>
  );
}

export function PersonCalendar() {
  const { id } = useParams();
  return <RecordCalendar userId={Number(id)} />;
}

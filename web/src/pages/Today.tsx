import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api, type Dashboard, type Status } from '../api';
import { useMe } from '../auth';
import { useAutoTour } from '../Tour';
import { TODAY_TOUR } from '../tours';
import { BankNote, DayExtras, PaperBlock } from '../Day';
import { Button, Card, ErrorText, EVENT_LABEL, fmt12, fmtDate, fmtH, inputCls, Loading, Ring, STATUS_LABEL, useAsync } from '../ui';

function greeting(now: string) {
  const h = Number(now.slice(0, 2));
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

/** The time card: two slots, IN and OUT. Times land as violet stamps. */
function TimeCard({ d, onChange }: { d: Dashboard; onChange: (d: Dashboard) => void }) {
  const log = d.todayLog;
  const [time, setTime] = useState(d.now);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [justStamped, setJustStamped] = useState<'in' | 'out' | null>(null);
  useEffect(() => setTime(d.now), [d.now, log?.realIn]);

  const act = async (kind: 'in' | 'out') => {
    setBusy(true); setErr(null);
    try { onChange(await api.post<Dashboard>(`/clock/${kind}`, { time })); setJustStamped(kind); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  const offToday = log && log.status !== 'onsite';
  const slot = (label: string, value: string | null, kind: 'in' | 'out', hint?: string) => (
    <div className="flex-1 min-w-0">
      <div className="text-sm font-semibold text-ink-soft">{label}</div>
      <div className="h-14 flex items-center">
        {value
          ? <span className={`inline-block whitespace-nowrap font-display font-extrabold text-[1.55rem] sm:text-[1.9rem] tnum text-stamp border-2 border-stamp rounded-lg px-2 leading-tight ${justStamped === kind ? 'stamp-land' : '-rotate-3'}`}>{fmt12(value)}</span>
          : <span className="font-display text-[1.9rem] text-line font-extrabold tnum">--:--</span>}
      </div>
      {hint && <div className="text-xs text-ink-soft mt-1">{hint}</div>}
    </div>
  );

  return (
    <section data-tour="timecard" className="relative bg-white rounded-3xl border-2 border-ink p-5 overflow-hidden" aria-label="Today's time card">
      <div className="flex items-baseline justify-between mb-3">
        <h2 className="text-lg font-bold">Time card</h2>
        <span className="text-sm text-ink-soft">{fmtDate(d.today)}</span>
      </div>
      {offToday ? (
        <p className="font-display text-2xl font-bold py-4">{STATUS_LABEL[log.status as Status]} today</p>
      ) : (
        <>
          <div className="flex gap-4 border-y border-dashed border-line py-3">
            {slot('IN', log?.realIn ?? null, 'in')}
            <div className="w-px bg-line" />
            {slot('OUT', log?.realOut ?? null, 'out', !log?.realOut && d.suggestions.paperOut ? `Paper OUT: ${fmt12(d.suggestions.paperOut)}` : undefined)}
          </div>
          {!log?.realOut && (
            <div className="mt-4 flex gap-2 items-end">
              <label className="flex-1">
                <span className="block text-sm font-semibold mb-1">{log?.realIn ? 'Leaving at' : 'Arrived at'}</span>
                <input type="time" className={`${inputCls} tnum text-lg`} value={time} onChange={(e) => setTime(e.target.value)} />
              </label>
              <Button kind={log?.realIn ? 'primary' : 'stamp'} className="py-3.5 px-6 text-lg" disabled={busy} onClick={() => act(log?.realIn ? 'out' : 'in')}>
                {log?.realIn ? 'Clock out' : 'Clock in'}
              </Button>
            </div>
          )}
          {!log?.realOut && d.anyTime && time > d.now && (
            <p className="text-sm mt-2 rounded-lg bg-stamp/10 text-stamp px-3 py-2">
              {fmt12(time)} is later than now. As a group admin with "Admins can set any time" on, you can save it ahead of time.
            </p>
          )}
          {log?.realIn && !log.realOut && (
            <p className="text-sm text-ink-soft mt-2">
              Your usual OUT is {fmt12(d.suggestions.realOut)}. For 8 hours on paper, sign out at <strong className="text-stamp">{fmt12(d.suggestions.paperOut)}</strong>.
            </p>
          )}
          {log?.realOut && d.todayPaper && (
            <div className="mt-4 space-y-3">
              <p className="font-display text-xl font-bold">You worked {fmtH(d.todayPaper.workedMin)} today.</p>
              <PaperBlock day={d.todayPaper} />
            </div>
          )}
        </>
      )}
      <ErrorText error={err} />
    </section>
  );
}

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** "Mon–Fri" for a run of days, otherwise a list like "Mon, Wed, Fri". */
function weekdaysText(days: number[]) {
  const order = [1, 2, 3, 4, 5, 6, 0].filter((d) => days.includes(d));
  const idx = order.map((d) => (d + 6) % 7);
  const run = idx.every((v, i) => i === 0 || v === idx[i - 1] + 1);
  return run && order.length > 2 ? `${WEEKDAY_SHORT[order[0]]}–${WEEKDAY_SHORT[order[order.length - 1]]}` : order.map((d) => WEEKDAY_SHORT[d]).join(', ');
}

const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400_000);
const withYear = (d: string, today: string) => fmtDate(d) + (d.slice(0, 4) !== today.slice(0, 4) ? `, ${d.slice(0, 4)}` : '');

/** Estimated finish date for the group target. Holidays and suspensions on work days push it back. */
function FinishLine({ d }: { d: Dashboard }) {
  const f = d.finish;
  if (!f) return null;
  const away = daysBetween(d.today, f.date);
  return (
    <Card tour="finish">
      <p className="text-sm font-semibold text-ink-soft">Estimated last day</p>
      <p className="font-display text-[2rem] leading-tight font-extrabold">{withYear(f.date, d.today)}</p>
      <p className="text-ink-soft">
        {away <= 0 ? 'That\'s today. Finish strong!' : away === 1 ? 'Tomorrow!' : `${away} days from now, ${f.workDays} of them work days.`}
      </p>
      {f.weeksSeen === 0 ? (
        <p className="text-sm mt-3">Guessing <strong>Mon–Fri</strong> at <strong className="tnum">{fmtH(f.perDayMin)}</strong> a day for now. Clock in and this learns your real schedule.</p>
      ) : (
        <p className="text-sm mt-3">
          From your logs, you go in <strong>{weekdaysText(f.weekdays)}</strong> and {f.paceFrom === 'recent'
            ? <>average <strong className="tnum">{fmtH(f.perDayMin)}</strong> a day</>
            : <>it's using <strong className="tnum">{fmtH(f.perDayMin)}</strong> a day until you finish one</>}.
          {(f.weeksSeen < 2 || f.paceDays < 4) && <span className="text-ink-soft"> It gets sharper as you log more weeks.</span>}
        </p>
      )}
      {f.fasterDate && <p className="text-sm mt-1">One more hour a day and you're done by <strong>{withYear(f.fasterDate, d.today)}</strong>.</p>}
      {f.skipped.length > 0 && (
        <details className="mt-3 rounded-xl bg-sky/10 px-3 py-2 text-sm">
          <summary className="cursor-pointer font-semibold text-sky">{f.skipped.length} day{f.skipped.length === 1 ? '' : 's'} off on the way</summary>
          <ul className="mt-1.5 space-y-0.5">
            {f.skipped.map((s) => <li key={s.date}><span className="tnum">{fmtDate(s.date)}</span>: {s.name} <span className="text-ink-soft">({EVENT_LABEL[s.type] ?? STATUS_LABEL[s.type as Status] ?? s.type})</span></li>)}
          </ul>
        </details>
      )}
      {f.afterEnd && <p className="text-sm text-danger mt-2">That's after your OJT end date. Longer days or a few Saturdays would help.</p>}
    </Card>
  );
}

function QuickStatus({ onChange }: { onChange: (d: Dashboard) => void }) {
  const [err, setErr] = useState<string | null>(null);
  const set = async (status: Status) => {
    try { onChange(await api.post<Dashboard>('/status/today', { status })); } catch (e) { setErr((e as Error).message); }
  };
  return (
    <div data-tour="status">
      <p className="text-sm font-semibold mb-2">Not going in today?</p>
      <div className="flex flex-wrap gap-2">
        {(['absent', 'class_suspension', 'storm_suspension', 'holiday'] as Status[]).map((s) => (
          <button key={s} onClick={() => set(s)} className="rounded-full border border-line bg-white px-3 py-1.5 text-sm font-semibold hover:border-ink/40">{STATUS_LABEL[s]}</button>
        ))}
      </div>
      <ErrorText error={err} />
    </div>
  );
}

export function Today() {
  const me = useMe();
  const { data: d, error, setData, reload } = useAsync(() => api.get<Dashboard>('/dashboard'), []);
  useAutoTour(TODAY_TOUR, !!d);
  if (error) return <ErrorText error={error} />;
  if (!d) return <Loading />;

  return (
    <div className="space-y-5">
      <header>
        <p className="text-ink-soft">{fmtDate(d.today)}</p>
        <h1 className="text-[2rem] leading-tight font-extrabold">{greeting(d.now)}, {me.displayName.split(' ')[0]}.</h1>
      </header>

      {d.forgotOut.map((date) => (
        <Link key={date} to={`/calendar?day=${date}`} className="block rounded-2xl bg-danger/10 border border-danger/30 p-3 text-danger font-semibold">
          You're still clocked in from {fmtDate(date)}. Tap to add your OUT time.
        </Link>
      ))}
      {d.pendingInvites > 0 && (
        <Link to="/groups" className="block rounded-2xl bg-stamp-soft border border-stamp/30 p-3 text-stamp font-semibold">
          You have {d.pendingInvites} group invite{d.pendingInvites > 1 ? 's' : ''} waiting.
        </Link>
      )}
      {d.todayEvents.map((e) => (
        <p key={e.id} className="rounded-2xl bg-sky/10 text-sky p-3 font-semibold">{EVENT_LABEL[e.type]}: {e.name}</p>
      ))}

      <TimeCard d={d} onChange={setData} />
      {!d.todayLog && <QuickStatus onChange={setData} />}

      <Card tour="progress" className="flex items-center gap-5">
        <Ring value={d.completedMin} max={d.group?.targetMin ?? 0} size={124}>
          <div>
            <div className="font-display font-extrabold text-2xl tnum leading-none">{Math.floor(d.completedMin / 60)}</div>
            <div className="text-xs text-ink-soft">{d.group ? `of ${d.group.targetMin / 60} h` : 'hours'}</div>
          </div>
        </Ring>
        <div className="min-w-0 space-y-1.5">
          {d.group
            ? <p className="font-display text-xl font-bold leading-tight">{fmtH(d.remainingMin ?? 0)} to go</p>
            : <p className="font-semibold">Join or create a group to set a target. <Link to="/groups" className="underline underline-offset-4">Groups</Link></p>}
          {d.group && <p className="text-sm text-ink-soft">Target from {d.group.name}</p>}
          {d.nextSpill && <p className="text-sm"><span className="stamp rounded px-1 font-semibold">{fmtH(d.bankedMin)}</span> extra still to land on paper. Next on {fmtDate(d.nextSpill.date)}.</p>}
          {d.unplacedMin > 0 && <p className="text-sm text-danger">{fmtH(d.unplacedMin)} can't be placed before your OJT end date.</p>}
        </div>
      </Card>

      {d.bank.leftMin > 0 && <BankNote bank={d.bank} userId="me" calendarLink onChanged={reload} />}

      <FinishLine d={d} />

      <Card tour="notes">
        <h2 className="text-lg font-bold mb-3">Today's notes</h2>
        <DayExtras date={d.today} />
      </Card>
    </div>
  );
}

import { useEffect, useRef, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { api, type Me } from '../api';
import { useAuth } from '../auth';
import { useTour } from '../Tour';
import { ALL_TOURS } from '../tours';
import { Button, Card } from '../ui';

function Q({ q, id, children }: { q: string; id?: string; children: ReactNode }) {
  const { hash } = useLocation();
  const ref = useRef<HTMLDetailsElement>(null);
  const linked = !!id && hash === `#${id}`;
  useEffect(() => {
    if (linked && ref.current) { ref.current.open = true; ref.current.scrollIntoView({ block: 'start' }); }
  }, [linked]);
  return (
    <details ref={ref} id={id} className="group border-b border-line last:border-0 py-3 scroll-mt-20">
      <summary className="cursor-pointer font-semibold list-none flex justify-between gap-3">
        {q}<span aria-hidden className="text-ink-soft group-open:rotate-45 transition-transform">+</span>
      </summary>
      <div className="mt-2 text-[15px] leading-relaxed space-y-2 text-ink">{children}</div>
    </details>
  );
}

function Steps({ children }: { children: ReactNode }) {
  return <ol className="list-decimal pl-5 space-y-1">{children}</ol>;
}

export function HelpPage() {
  const { me, setMe } = useAuth();
  const { start } = useTour();
  const nav = useNavigate();
  const isAdmin = !!me?.isSuperAdmin;

  const replay = (t: (typeof ALL_TOURS)[number]) => {
    sessionStorage.removeItem(`ojt-tour-seen-${t.tour.id}`);
    if (t.tour.id === 'group') { nav('/groups'); return; }
    nav(t.path);
    setTimeout(() => start(t.tour), 500);
  };

  return (
    <div className="space-y-5">
      <h1 className="text-3xl font-extrabold">Guide</h1>

      <Card>
        <h2 className="text-lg font-bold mb-1">Show me around again</h2>
        <p className="text-sm text-ink-soft mb-3">Replays the tips with arrows on each screen.</p>
        <div className="flex flex-wrap gap-2">
          {ALL_TOURS.filter((t) => t.tour.id !== 'group').map((t) => <Button key={t.tour.id} kind="ghost" onClick={() => replay(t)}>{t.label}</Button>)}
        </div>
        <p className="text-sm text-ink-soft mt-3">The group tips show the next time you open a group.</p>
        {!!me?.ui?.toursDone?.length && (
          <Button kind="quiet" className="!px-0 mt-2" onClick={async () => {
            setMe(await api.patch<Me>('/me/ui', { resetTours: true }));
            Object.keys(sessionStorage).filter((k) => k.startsWith('ojt-tour-seen-')).forEach((k) => sessionStorage.removeItem(k));
          }}>Turn all tips back on</Button>
        )}
      </Card>

      <Card>
        <h2 className="text-lg font-bold mb-1">Daily use</h2>
        <Q q="How do I clock in and out?">
          <Steps>
            <li>Open <Link to="/" className="underline underline-offset-4">Today</Link> when you arrive.</li>
            <li>Check the time in the box. Change it if you got in earlier.</li>
            <li>Tap <strong>Clock in</strong>. Your time gets stamped on the card.</li>
            <li>When you leave, check the time and tap <strong>Clock out</strong>.</li>
          </Steps>
          <p>Under the card you'll see the time to sign out on paper for an 8-hour day.</p>
        </Q>
        <Q q="I clocked in or out at the wrong time">
          <Steps>
            <li>Open <Link to="/calendar" className="underline underline-offset-4">Calendar</Link> and tap the day.</li>
            <li>Tap <strong>Edit day</strong>, fix the IN or OUT, and tap <strong>Save changes</strong>.</li>
          </Steps>
          <p>A change under an hour from what you first saved is a quick correction. An hour or more asks for a short reason, like “Forgot to clock out, left at 5”. Every change is kept in the day's edit history.</p>
        </Q>
        <Q q="I forgot to clock out yesterday">
          <p>A red banner on Today says you're still clocked in. Tap it, then <strong>Edit day</strong> and add the time you actually left.</p>
        </Q>
        <Q q="I forgot to log a whole day">
          <p>Open Calendar, tap the day, then <strong>Log this day</strong>. Pick Onsite and enter IN and OUT. Your group admin can also do it for you.</p>
        </Q>
        <Q q="I logged the wrong day">
          <p>Open that day in Calendar, tap <strong>Edit day</strong>, then <strong>Delete</strong>. It asks for a reason so the history stays clear. If you meant a different status (like absent), just change the status instead.</p>
        </Q>
        <Q q="Absent, suspension, or holiday?">
          <p>On Today, tap the matching button under the time card. For other days, use Calendar. These days count as 0 hours, and extra hours won't be placed on them.</p>
        </Q>
      </Card>

      <Card>
        <h2 className="text-lg font-bold mb-1">How the hours work</h2>
        <Q q="What's the difference between real and paper hours?">
          <p><span className="bg-real rounded px-1">Real</span> is what you actually worked: OUT minus IN, minus the 1-hour lunch.</p>
          <p><span className="stamp rounded px-1">Paper</span> is what goes on the time record, capped at 8 hours a day. Anything over 8 is extra, and it moves to your next free weekday on paper.</p>
          <p>Only real onsite hours count toward your target. Moving extra hours around never adds or loses time.</p>
        </Q>
        <Q q="Where do my extra hours go?">
          <p>To the next weekday you didn't go in, filling it up to 8 hours. Government interns skip Fridays; nobody gets weekends. Holidays, suspensions and absent days are skipped too.</p>
          <p>If you have class part of the day, set your shift to Morning or Afternoon (below) so extra hours stay out of class time.</p>
          <p>You can change which days can get extra hours, and whether they can fill earlier empty days in the same week, in <Link to="/settings" className="underline underline-offset-4">Settings</Link>.</p>
        </Q>
        <Q q="Why is a future day already filled?">
          <p>That's extra time carried forward from a long day, shown faded as <em>projected</em>. If you end up going in that day, the extra hours just move to the next free day.</p>
        </Q>
        <Q id="shift" q="Can extra hours go only in the morning or only in the afternoon?">
          <p>Yes. Open any extra-hours day on the <Link to="/calendar" className="underline underline-offset-4">Calendar</Link>, or go to <Link to="/settings" className="underline underline-offset-4">Settings</Link> → Hours, and pick a shift:</p>
          <ul className="list-disc pl-5 space-y-1">
            <li><b>Whole day</b> (the default): starts at 8:00 AM and can fill up to 5:00 PM. Anything more keeps moving to later free days.</li>
            <li><b>Morning</b>: only 8:00 AM – 12:00 PM, so up to 4 hours a day.</li>
            <li><b>Afternoon</b>: only 1:00 PM – 5:00 PM, so up to 4 hours a day.</li>
          </ul>
          <p>With Morning or Afternoon, extra hours go to your next free day only. Whatever doesn't fit there is banked (see the next question).</p>
        </Q>
        <Q id="banked-hours" q="What are banked hours?">
          <p>Extra hours that didn't fit your Morning or Afternoon shift on your next free day. Say you work three 11-hour days and only one free afternoon is left: 4 hours fit there, and the rest is banked.</p>
          <p>Banked hours are already counted in your total. The bank only decides where they show up on paper, and nothing moves until you or a group admin pick a day. You'll see a note on Today and on the Calendar while some are waiting.</p>
          <p><b>To put them on a day you choose:</b></p>
          <Steps>
            <li>Open the <Link to="/calendar" className="underline underline-offset-4">Calendar</Link> and tap a free day: no log, no holiday, after the day you earned them.</li>
            <li>Under <em>Put banked hours here</em>, pick how many hours and tap <em>Put them here</em>.</li>
            <li>The day only takes what fits your shift; the rest stays banked.</li>
          </Steps>
          <p><b>To let the app place them:</b> tap <em>Spread them for me</em>. It fills your next free days, up to your shift's limit each. It asks you to check with your HR or OJT coordinator first (see the next question).</p>
          <p><b>To undo:</b> open the day and tap <em>Move them back to the bank</em>. If you later log that day, or a holiday lands on it, the hours go back to the bank by themselves.</p>
          <p>Group admins can place or move back banked hours for people in their group. It shows up in the activity log, and you get a notification.</p>
        </Q>
        <Q id="banked-hours-rules" q="Is moving hours to another day allowed where I work?">
          <p>It depends on your office and your school, so ask your HR or OJT coordinator before placing banked hours. Most people never need this: it only comes up when long days outnumber the free half-days you have left.</p>
          <p><b>For regular employees</b>, the Labor Code is strict. Normal work is at most 8 hours a day (Article 83). Work past 8 hours is overtime, paid at least 25% more on ordinary days and more on rest days and holidays (Article 87). Extra hours on one day can't make up for a short day on another (Article 88). So private companies usually don't “bank” hours: they pay overtime or don't allow it.</p>
          <p><b>For OJT student interns</b>, things are usually looser. Under CHED's student internship rules, interns are generally treated as trainees, not employees, and the hours are set by your school's internship plan and the agreement with your office. That's why many offices just count total hours toward a target like 300 or 486.</p>
          <p><b>Bottom line:</b> paper hours have to match what the person who signs your DTR agrees to. If they only accept the hours you worked on each day, don't place banked hours. Show them your real hours instead (you can export them from Settings).</p>
          <p className="text-sm text-ink-soft">This is a plain summary, not legal advice. Your office and coordinator have the final say.</p>
        </Q>
      </Card>

      <Card>
        <h2 className="text-lg font-bold mb-1">Groups</h2>
        <Q q="How do I join my friends' group?">
          <p>Ask a group admin for the invite link and open it. If you don't have an account yet, you'll sign up first and land straight in the group. They can also invite you by name, and you accept it on the Groups page.</p>
        </Q>
        <Q q="How do I invite people? (group admins)">
          <Steps>
            <li>Open your group and tap <strong>Invite people</strong>.</li>
            <li>Tap <strong>Create and copy link</strong> and paste it in your group chat.</li>
          </Steps>
          <p>You can set when the link expires and how many people can use it, and turn it off any time.</p>
        </Q>
        <Q q="We all went in or out at the same time (group admins)">
          <p>On the group page, tap <strong>Clock in together</strong>, tick everyone, set the time and tap the button. Switch to <strong>Clock out</strong> when you leave together.</p>
        </Q>
        <Q q="We have days from before using the app (group admins)">
          <p>On the group page, tap <strong>Add past days</strong>. Pick the people, the date range, which weekdays you went in, and the times. It shows how many days it will add before you save.</p>
        </Q>
        <Q q="Can group admins see my notes and photos?">
          <p>No. Admins see your times and statuses so they can help fix them. Notes and photos are only ever visible to you.</p>
        </Q>
      </Card>

      <Card>
        <h2 className="text-lg font-bold mb-1">Account</h2>
        <Q q="I forgot my password">
          <p>Ask the app admin for a reset code, then use <strong>Have a reset code?</strong> on the login page. Codes work once and last 24 hours.</p>
        </Q>
        <Q q="How do I keep a copy of my records?">
          <p>In <Link to="/settings" className="underline underline-offset-4">Settings</Link>, download the Excel file (real and paper records by month), your photos, or everything.</p>
        </Q>
        {isAdmin && (
          <Q q="Adding a storm suspension for everyone (super admin)">
            <p>Open <Link to="/admin" className="underline underline-offset-4">Admin</Link>, then <strong>Add</strong> under Holidays for everyone. Group admins can add one just for their group from the group page.</p>
          </Q>
        )}
      </Card>
    </div>
  );
}

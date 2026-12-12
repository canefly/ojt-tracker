import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { BrowserRouter, Navigate, NavLink, Route, Routes, useLocation, useSearchParams } from 'react-router';
import { api, type Dashboard } from './api';
import { AuthProvider, useAuth } from './auth';
import { Avatar, Loading } from './ui';
import { AcceptLegal, Login, Reset, Signup } from './pages/Auth';
import { AdminPage } from './pages/Admin';
import { CalendarPage } from './pages/Calendar';
import { GroupPage, GroupsPage } from './pages/Groups';
import { NotificationsPage } from './pages/Notifications';
import { PeoplePage, PersonPage } from './pages/People';
import { SettingsPage } from './pages/Settings';
import { Today } from './pages/Today';
import { HelpPage } from './pages/Help';
import { ActivityPage } from './pages/Activity';
import { JoinPage, safeNext } from './pages/Join';
import { TourProvider } from './Tour';
import { ConnectPage } from './pages/Connect';

const Icon = {
  today: <path d="M4 6h16v13H4zM4 10h16M8 3v4M16 3v4M9 14l2 2 4-4" />,
  calendar: <path d="M4 6h16v13H4zM4 10h16M8 3v4M16 3v4M8 14h2M14 14h2M8 17h2" />,
  groups: <path d="M8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM16 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM2 20c0-3 3-5 6-5s6 2 6 5M14 15.5c.6-.3 1.3-.5 2-.5 3 0 6 2 6 5" />,
  people: <path d="M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4" />,
  help: <path d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14M12 17.5v.01" />,
  bell: <path d="M6 16V11a6 6 0 1 1 12 0v5l2 2H4zM10 20a2 2 0 0 0 4 0" />,
};
const Svg = ({ d, className = 'size-6' }: { d: ReactNode; className?: string }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>{d}</svg>
);

function Shell({ children, unread }: { children: ReactNode; unread: number }) {
  const { me } = useAuth();
  const nav = [
    { to: '/', label: 'Today', icon: Icon.today, end: true },
    { to: '/calendar', label: 'Calendar', icon: Icon.calendar },
    { to: '/groups', label: 'Groups', icon: Icon.groups },
    { to: '/people', label: 'People', icon: Icon.people },
  ];
  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-30 bg-paper/90 backdrop-blur border-b border-line">
        <div className="max-w-4xl mx-auto px-4 h-14 flex items-center gap-2 md:gap-4">
          <NavLink to="/" className="flex items-center gap-2 font-display font-extrabold whitespace-nowrap shrink-0" aria-label="OJT Tracker, Today"><img src="/favicon.svg" alt="" className="size-7" /><span className="sm:max-md:hidden">OJT Tracker</span></NavLink>
          <nav className="hidden sm:flex gap-0.5 md:gap-1 md:ml-4 min-w-0">
            {nav.map((n) => <NavLink key={n.to} to={n.to} end={n.end} data-tour={n.to === '/calendar' ? 'nav-calendar' : undefined} className={({ isActive }) => `px-3 py-1.5 rounded-lg font-semibold ${isActive ? 'bg-ink text-paper' : 'hover:bg-line/60'}`}>{n.label}</NavLink>)}
            {me?.isSuperAdmin && <NavLink to="/admin" className={({ isActive }) => `px-3 py-1.5 rounded-lg font-semibold ${isActive ? 'bg-ink text-paper' : 'hover:bg-line/60'}`}>Admin</NavLink>}
          </nav>
          <div className="ml-auto flex items-center gap-1 shrink-0">
            <NavLink to="/help" data-tour="help" className="p-2 rounded-full hover:bg-line/60" aria-label="Guide and help"><Svg d={Icon.help} /></NavLink>
            <NavLink to="/notifications" className="relative p-2 rounded-full hover:bg-line/60" aria-label={`Notifications${unread ? `, ${unread} new` : ''}`}>
              <Svg d={Icon.bell} />
              {unread > 0 && <span className="absolute top-1 right-1 min-w-4 h-4 px-1 rounded-full bg-danger text-white text-[10px] font-bold grid place-items-center tnum">{unread}</span>}
            </NavLink>
            <NavLink to="/settings" aria-label="Settings" className="shrink-0 ml-1">{me && <Avatar user={me} size={32} />}</NavLink>
          </div>
        </div>
      </header>
      <main className="max-w-2xl mx-auto px-4 pt-5 pb-28 sm:pb-12">{children}</main>
      <nav className="sm:hidden fixed bottom-0 inset-x-0 z-30 bg-white border-t border-line grid grid-cols-4 pb-[env(safe-area-inset-bottom)]">
        {nav.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.end} data-tour={n.to === '/calendar' ? 'nav-calendar' : undefined} className={({ isActive }) => `flex flex-col items-center py-2 text-xs font-semibold ${isActive ? 'text-ink' : 'text-ink-soft'}`}>
            {({ isActive }) => <><span className={`px-4 py-0.5 rounded-full ${isActive ? 'bg-real' : ''}`}><Svg d={n.icon} /></span>{n.label}</>}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}

/** Just logged in or signed up: go where the login page was asked to send you (e.g. an invite link). */
function AfterAuth() {
  const [params] = useSearchParams();
  return <Navigate to={safeNext(params.get('next'))} replace />;
}

function AppRoutes() {
  const { me, loading } = useAuth();
  const loc = useLocation();
  const [unread, setUnread] = useState(0);
  const refreshUnread = useCallback(() => { api.get<Dashboard>('/dashboard').then((d) => setUnread(d.unreadNotifications)).catch(() => {}); }, []);
  useEffect(() => { if (me && !me.needsLegal) refreshUnread(); }, [me, loc.pathname, refreshUnread]);

  if (loading) return <Loading />;
  if (!me) {
    return (
      <Routes>
        <Route path="/signup" element={<Signup />} />
        <Route path="/reset" element={<Reset />} />
        <Route path="/join/:code" element={<JoinPage />} />
        <Route path="*" element={<Login />} />
      </Routes>
    );
  }
  if (me.needsLegal) return <AcceptLegal />;
  if (loc.pathname === '/login' || loc.pathname === '/signup') return <Routes><Route path="*" element={<AfterAuth />} /></Routes>;
  if (loc.pathname === '/connect') return <ConnectPage />;
  if (loc.pathname.startsWith('/join/')) return <Routes><Route path="/join/:code" element={<JoinPage />} /></Routes>;
  return (
    <Shell unread={unread}>
      <Routes>
        <Route path="/" element={<Today />} />
        <Route path="/calendar" element={<CalendarPage />} />
        <Route path="/groups" element={<GroupsPage />} />
        <Route path="/groups/:id" element={<GroupPage />} />
        <Route path="/groups/:id/activity" element={<ActivityPage scope="group" />} />
        <Route path="/people" element={<PeoplePage />} />
        <Route path="/people/:id" element={<PersonPage />} />
        <Route path="/notifications" element={<NotificationsPage onRead={() => setUnread(0)} />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/help" element={<HelpPage />} />
        {me.isSuperAdmin && <Route path="/admin" element={<AdminPage />} />}
        {me.isSuperAdmin && <Route path="/admin/activity" element={<ActivityPage scope="admin" />} />}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Shell>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <TourProvider>
          <AppRoutes />
        </TourProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}

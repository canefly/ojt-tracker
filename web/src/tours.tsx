// The words for each guided tour. Steps whose element isn't on the page are skipped automatically.
import type { TourDef } from './Tour';

export const TODAY_TOUR: TourDef = {
  id: 'today',
  steps: [
    { title: 'Welcome to your time card', body: <>You only ever enter your <strong>real</strong> IN and OUT. The app works out the 8-hour paper record and where your extra hours go.</> },
    { target: 'timecard', title: 'Clock in when you arrive', body: <>Tap <strong>Clock in</strong>. Got in earlier and forgot? Change the time first, then tap it. When you leave, the same button becomes <strong>Clock out</strong>.</> },
    { target: 'status', title: 'Not going in?', body: <>Mark the day as absent, a class or storm suspension, or a holiday. These count as 0 hours and extra hours skip them.</> },
    { target: 'progress', title: 'Your progress', body: <>Real hours fill the ring toward your group's target. <span className="stamp rounded px-1">Banked</span> hours are extra time waiting to land on your next free weekday on paper.</> },
    { target: 'notes', title: 'Notes and photos', body: <>Jot down what you did and add photos. Only you can see these, not even group admins.</> },
    { target: 'nav-calendar', title: 'Fix a wrong IN or OUT', body: <>Clocked the wrong time? Open <strong>Calendar</strong>, tap the day, then <strong>Edit day</strong>. Changes under an hour are just corrections; bigger ones ask for a reason.</> },
    { target: 'help', title: 'Lost? Tap here', body: <>The <strong>?</strong> opens the guide with step-by-step fixes, and lets you replay these tips any time.</> },
  ],
};

export const CALENDAR_TOUR: TourDef = {
  id: 'calendar',
  steps: [
    { target: 'cal-grid', title: 'Your month at a glance', body: <><span className="bg-real rounded px-1">Yellow</span> days are real onsite hours. <span className="stamp rounded px-1">Dashed violet</span> days hold extra hours on paper. Faded ones haven't happened yet.</> },
    { target: 'cal-today', title: 'Tap any day', body: <>Opens the day: real times, paper times, where its extra hours went, your notes, and the edit history. Tap <strong>Edit day</strong> to fix a wrong IN or OUT, or <strong>Log this day</strong> if you forgot it.</> },
    { target: 'cal-legend', title: 'What the colours mean', body: <>Blue days are holidays or suspensions. A small violet dot means you wrote notes or added photos that day.</> },
  ],
};

export const GROUP_TOUR: TourDef = {
  id: 'group',
  steps: [
    { target: 'group-admin', title: "You're a group admin", body: <><strong>Clock in together</strong> clocks several people in or out at once with the same time. <strong>Add past days</strong> fills in days from before you used the app.</> },
    { target: 'group-in', title: "Who's in today", body: <>Everyone clocked in right now shows here, with the time they arrived.</> },
    { target: 'group-progress', title: 'Everyone\'s progress', body: <>Each ring fills toward the group's target. The leaderboard below ranks by hours done.</> },
    { target: 'group-invite', title: 'Bring your friends in', body: <><strong>Invite people</strong> makes a link you can paste in your group chat. People without an account sign up first and land straight in the group.</> },
  ],
};

export const ALL_TOURS = [
  { tour: TODAY_TOUR, path: '/', label: 'Today: clocking in and out' },
  { tour: CALENDAR_TOUR, path: '/calendar', label: 'Calendar: fixing days' },
  { tour: GROUP_TOUR, path: '/groups', label: 'Group page (open a group first)' },
];

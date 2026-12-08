import { BotError, gotoMember } from './session.mjs';

// The two "large room" spaces share one request form (the site's own words: every large room
// request is reviewed by an admin before it is confirmed). The hallway and women's conference
// rooms use a drag-on-a-grid picker instead, which this CLI does not drive yet.
export const LARGE_ROOMS = [
  { slug: 'large-event-space', name: 'Large Event Space', aliases: ['large', 'large room', 'big room', 'event space', 'large event'] },
  { slug: 'collaboration-room', name: 'Collaboration Room', aliases: ['collaboration', 'collab', 'collab room'] },
];
export const EVENT_TYPES = ['Meeting', 'Workshop', 'Class', 'Private event', 'Other'];

const squash = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

/** "the large room" / "large-event-space" / "collab" -> a LARGE_ROOMS entry, else an unsupported_room error. */
export function resolveRoom(query) {
  const q = squash(query).replace(/^the /, '');
  const forms = [q, q.replace(/ (?:room|space)$/, '')];
  const hit = LARGE_ROOMS.find((r) => [r.slug.replace(/-/g, ' '), squash(r.name), ...r.aliases].some((a) => forms.includes(a)));
  if (hit) return hit;
  throw new BotError('unsupported_room', `can only reach the large rooms (${LARGE_ROOMS.map((r) => r.name).join(', ')}); "${query}" is not one of them`, {
    rooms: LARGE_ROOMS.map((r) => r.name),
  });
}

/** "19:00", "7pm", "7:30 PM", "7 p.m." -> "19:00". Null when it is not a time. */
export function parseTime(s) {
  const m = String(s ?? '').trim().toLowerCase().match(/^(\d{1,2})(?::(\d{2}))?\s*(?:([ap])\.?m?\.?)?$/);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  if (min > 59) return null;
  if (m[3]) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (m[3] === 'p' ? 12 : 0);
  } else if (h > 23) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

export const minutes = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const hhmm = (mins) => `${String(Math.floor(mins / 60) % 24).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;

// "7:00 PM – 11:00 PM · Meeting"  (the site's "Already booked on this day" list items)
const BOOKED_RE = /(\d{1,2}:\d{2}\s*[AP]M)\s*[–-]\s*(\d{1,2}:\d{2}\s*[AP]M)(?:\s*·\s*(.+))?/i;

export function parseBookedLine(line) {
  const m = String(line).match(BOOKED_RE);
  if (!m) return null;
  const start = parseTime(m[1].replace(/\s+/g, ''));
  const end = parseTime(m[2].replace(/\s+/g, ''));
  if (!start || !end) return null;
  // "10:00 PM – 12:00 AM" ends at midnight, the end of that day
  const endMin = minutes(end) <= minutes(start) ? 24 * 60 : minutes(end);
  return { start, end: endMin === 24 * 60 ? '24:00' : end, label: m[3]?.trim() || null, raw: String(line).trim() };
}

/** Does [start, end) overlap any booked range? Back-to-back (end == next start) is fine. */
export function conflicts(booked, start, end) {
  const s = minutes(start);
  const e = minutes(end);
  return booked.filter((b) => s < (b.end === '24:00' ? 1440 : minutes(b.end)) && minutes(b.start) < e);
}

/** Free gaps inside the hours people book (7 AM - 10 PM) once the booked ranges are taken out. */
export function freeWindows(booked, from = '07:00', to = '22:00') {
  const sorted = booked.map((b) => [minutes(b.start), b.end === '24:00' ? 1440 : minutes(b.end)]).sort((a, b) => a[0] - b[0]);
  const out = [];
  let cursor = minutes(from);
  const stop = minutes(to);
  for (const [s, e] of sorted) {
    if (s > cursor) out.push({ start: hhmm(cursor), end: hhmm(Math.min(s, stop)) });
    cursor = Math.max(cursor, e);
    if (cursor >= stop) break;
  }
  if (cursor < stop) out.push({ start: hhmm(cursor), end: hhmm(stop) });
  return out.filter((w) => w.start !== w.end);
}

const isIsoDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

const bookPath = (room) => `/rooms/${room.slug}/book`;

// Sets the date field and returns that day's bookings as the page lists them. The list is fetched
// by the page when the date changes, so wait for that request rather than guessing a delay.
async function readBooked(page, date) {
  const input = page.locator('input[type=date]').first();
  if ((await input.inputValue()) !== date) {
    const fetched = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().includes('/book'), { timeout: 6000 }).catch(() => {});
    await input.fill(date);
    await fetched;
    await page.waitForTimeout(300);
  }
  const notice = page.getByText('Already booked on this day').first();
  if (!(await notice.count())) return [];
  const lines = await notice.locator('xpath=..').locator('li').allInnerTexts();
  // An entry whose times cannot be read still means the room is taken: keep it, whole-day.
  return lines.map((l) => parseBookedLine(l) ?? { start: '00:00', end: '24:00', label: null, raw: l.trim(), unparsed: true });
}

export async function rooms(page) {
  await gotoMember(page, '/rooms');
  const cards = await page.$$eval('main a[href$="/book"]', (as) => as.map((a) => ({
    slug: a.getAttribute('href').split('/')[2],
    name: a.closest('div.flex')?.querySelector('span')?.innerText.trim() ?? null,
    action: a.innerText.trim(),
  })));
  return {
    rooms: cards.map((c) => ({ ...c, supported: LARGE_ROOMS.some((r) => r.slug === c.slug), needsAdminApproval: c.action === 'Request' })),
  };
}

export async function availability(page, roomQuery, date) {
  const room = resolveRoom(roomQuery);
  if (!isIsoDate(date)) throw new BotError('usage', 'availability needs a date as YYYY-MM-DD');
  await gotoMember(page, bookPath(room));
  const booked = await readBooked(page, date);
  return { room: room.name, slug: room.slug, date, booked, free: freeWindows(booked) };
}

async function chooseType(page, type) {
  // A custom select: the visible trigger button shows the current value, the options are a popup.
  const trigger = page.getByRole('combobox').first();
  await trigger.click();
  await page.getByRole('option', { name: type, exact: true }).click();
}

export async function book(page, roomQuery, req, { dryRun = false } = {}) {
  const room = resolveRoom(roomQuery);
  const start = parseTime(req.start);
  const end = parseTime(req.end);
  const type = EVENT_TYPES.find((t) => t.toLowerCase() === String(req.type ?? 'Other').toLowerCase());
  if (!isIsoDate(req.date)) throw new BotError('usage', 'book needs a date as YYYY-MM-DD');
  if (!start || !end) throw new BotError('usage', 'book needs a start and end time, like 19:00 or 7pm');
  if (minutes(end) <= minutes(start)) throw new BotError('usage', 'the end time must be after the start time');
  if (!String(req.title ?? '').trim()) throw new BotError('usage', 'book needs a title (--title)');
  if (!type) throw new BotError('usage', `--type must be one of ${EVENT_TYPES.join(', ')}`);
  const target = { room: room.name, date: req.date, start, end, title: req.title.trim(), type, people: req.people ?? null };

  await gotoMember(page, bookPath(room));
  const booked = await readBooked(page, req.date);
  const clash = conflicts(booked, start, end);
  if (clash.length) throw new BotError('conflict', `${room.name} is already booked then`, { requested: target, booked: clash, free: freeWindows(booked) });

  await chooseType(page, type);
  if (req.people) await page.locator('#attendees').fill(String(req.people));
  await page.locator('#start_time').fill(start);
  await page.locator('#end_time').fill(end);
  await page.locator('#event_title').fill(target.title);
  if (req.details) await page.locator('#details').fill(req.details);

  const form = page.locator('form').filter({ has: page.getByRole('button', { name: 'Submit reservation request' }) });
  const valid = await form.evaluate((f) => f.checkValidity());
  if (dryRun) return { dryRun: true, wouldRequest: target, formValid: valid, booked };
  if (!valid) throw new BotError('form_invalid', 'the site form rejected the details', { requested: target });

  const before = page.url();
  await form.getByRole('button', { name: 'Submit reservation request' }).click();
  // Success is the site leaving the form or saying so; anything else is reported, never retried
  // (a retry could file the same request twice and email the admins again).
  const outcome = await page
    .waitForFunction(
      (url) => location.href !== url || document.querySelector('[data-sonner-toast]') || document.querySelector('[role=alert]'),
      before,
      { timeout: 12000 },
    )
    .then(() => true, () => false);
  const toast = await page.locator('[data-sonner-toast], [role=alert]').allInnerTexts();
  const left = page.url() !== before;
  if (!outcome || (!left && !toast.length)) throw new BotError('booking_unconfirmed', 'the site did not confirm the request; check Your reservations on the Rooms page before trying again', { requested: target, toast });

  await gotoMember(page, '/rooms');
  const mine = await mineText(page);
  if (!left && toast.some((t) => /error|fail|unable|already|conflict|invalid/i.test(t))) {
    throw new BotError('request_failed', 'the site refused the request', { requested: target, toast, reservations: mine });
  }
  return { requested: target, needsAdminApproval: true, toast, reservations: mine };
}

async function mineText(page) {
  const text = await page.locator('main').innerText();
  const i = text.indexOf('Your reservations');
  return i < 0 ? [] : text.slice(i + 'Your reservations'.length).split('\n').map((l) => l.trim()).filter((l) => l && !/^7321 Ridgeway ·/.test(l));
}

export async function mine(page) {
  await gotoMember(page, '/rooms');
  return { reservations: await mineText(page) };
}

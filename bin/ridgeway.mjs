#!/usr/bin/env node
import { BotError, withSession } from '../src/session.mjs';
import { block, leave, lookup, status } from '../src/parking.mjs';
import { availability, book, mine, rooms } from '../src/rooms.mjs';
import { login } from '../src/login.mjs';

const USAGE = `usage:
  ridgeway status                    who am I blocking right now
  ridgeway lookup <plate|name>       cars in the lot matching the query (read-only)
  ridgeway block <plate|name> [--dry-run]
                                     report that I'm blocking that car (clears any previous block first)
  ridgeway leave                     clear my current block ("I'm leaving")
  ridgeway rooms                     the bookable rooms, and which of them this CLI can drive
  ridgeway availability <room> <YYYY-MM-DD>
                                     what is already booked in a large room that day, and the free windows
  ridgeway book <room> --date YYYY-MM-DD --start 19:00 --end 21:00 --title "Table tennis"
                [--type Meeting|Workshop|Class|"Private event"|Other] [--people N] [--details TEXT] [--dry-run]
                                     request a large room (an admin approves it); refuses a clash
  ridgeway reservations              my room reservations, as the Rooms page lists them
  ridgeway login <email> [--code-file <path>]
                                     request an emailed sign-in code and save the session
Output is one JSON object on stdout; exit code 0 ok, 2 needs attention (ambiguous, conflict, needs_login, ...), 1 unexpected.`;

// Flags that take a value; every other --flag is a boolean. Whatever is left is the positional words.
const VALUE_FLAGS = new Set(['code-file', 'date', 'start', 'end', 'title', 'type', 'people', 'details']);
const argv = process.argv.slice(2);
const flags = {};
const pos = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (!a.startsWith('--')) pos.push(a);
  else if (VALUE_FLAGS.has(a.slice(2))) flags[a.slice(2)] = argv[++i];
  else flags[a.slice(2)] = true;
}
const dryRun = flags['dry-run'] === true;
const [cmd, ...rest] = pos;
const query = rest.join(' ').trim();

async function run() {
  switch (cmd) {
    case 'status': return withSession((p) => status(p));
    case 'lookup':
      if (!query) throw new BotError('usage', 'lookup needs a plate or name');
      return withSession((p) => lookup(p, query));
    case 'block':
      if (!query) throw new BotError('usage', 'block needs a plate or name');
      return withSession((p) => block(p, query, { dryRun }));
    case 'leave': return withSession((p) => leave(p));
    case 'rooms': return withSession((p) => rooms(p));
    case 'availability': {
      const [room, date] = [rest.slice(0, -1).join(' '), rest.at(-1)];
      if (!room || !date) throw new BotError('usage', 'availability needs a room and a date (YYYY-MM-DD)');
      return withSession((p) => availability(p, room, date));
    }
    case 'book':
      if (!query) throw new BotError('usage', 'book needs a room');
      return withSession((p) => book(p, query, {
        date: flags.date, start: flags.start, end: flags.end, title: flags.title, type: flags.type,
        people: flags.people, details: flags.details,
      }, { dryRun }));
    case 'reservations': return withSession((p) => mine(p));
    case 'login':
      if (!query) throw new BotError('usage', 'login needs an email');
      return login(query, flags['code-file']);
    default: throw new BotError('usage', USAGE);
  }
}

try {
  console.log(JSON.stringify({ ok: true, ...(await run()) }));
} catch (e) {
  const known = e instanceof BotError;
  console.log(JSON.stringify({ ok: false, error: known ? e.code : 'unexpected', message: e.message, ...(known ? e.extra : {}) }));
  process.exit(known ? 2 : 1);
}

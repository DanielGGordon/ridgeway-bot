import test from 'node:test';
import assert from 'node:assert/strict';
import { conflicts, freeWindows, parseBookedLine, parseTime, resolveRoom } from '../src/rooms.mjs';

test('resolveRoom takes the words people say', () => {
  for (const q of ['large room', 'the large room', 'Large', 'big room', 'large event space', 'large-event-space', 'Large Event Space'])
    assert.equal(resolveRoom(q).slug, 'large-event-space', q);
  for (const q of ['collaboration room', 'the collab room', 'collaboration'])
    assert.equal(resolveRoom(q).slug, 'collaboration-room', q);
});

test('resolveRoom refuses rooms it cannot drive, naming the ones it can', () => {
  assert.throws(() => resolveRoom('hallway conference room'), (e) => e.code === 'unsupported_room' && e.extra.rooms.includes('Large Event Space'));
});

test('parseTime reads spoken and 24h times', () => {
  assert.equal(parseTime('19:00'), '19:00');
  assert.equal(parseTime('7pm'), '19:00');
  assert.equal(parseTime('7:30 PM'), '19:30');
  assert.equal(parseTime('7 p.m.'), '19:00');
  assert.equal(parseTime('12am'), '00:00');
  assert.equal(parseTime('12pm'), '12:00');
  assert.equal(parseTime('9'), '09:00');
  assert.equal(parseTime('13pm'), null);
  assert.equal(parseTime('25:00'), null);
  assert.equal(parseTime('noon'), null);
});

test('parseBookedLine reads the site list item', () => {
  assert.deepEqual(parseBookedLine('7:00 PM – 11:00 PM · Meeting'), { start: '19:00', end: '23:00', label: 'Meeting', raw: '7:00 PM – 11:00 PM · Meeting' });
  assert.equal(parseBookedLine('9:00 AM - 10:30 AM').end, '10:30');
  assert.equal(parseBookedLine('10:00 PM – 12:00 AM').end, '24:00');
  assert.equal(parseBookedLine('all day'), null);
});

test('conflicts: overlap blocks, back-to-back does not', () => {
  const booked = [parseBookedLine('7:00 PM – 11:00 PM · Meeting')];
  assert.equal(conflicts(booked, '19:00', '21:00').length, 1);
  assert.equal(conflicts(booked, '18:00', '19:30').length, 1);
  assert.equal(conflicts(booked, '22:00', '23:30').length, 1);
  assert.equal(conflicts(booked, '17:00', '19:00').length, 0);
  assert.equal(conflicts(booked, '23:00', '23:30').length, 0);
  assert.equal(conflicts([], '19:00', '21:00').length, 0);
});

test('freeWindows are the gaps inside 7am-10pm', () => {
  assert.deepEqual(freeWindows([]), [{ start: '07:00', end: '22:00' }]);
  assert.deepEqual(freeWindows([parseBookedLine('7:00 PM – 11:00 PM')]), [{ start: '07:00', end: '19:00' }]);
  assert.deepEqual(
    freeWindows([parseBookedLine('9:00 AM – 10:00 AM'), parseBookedLine('1:00 PM – 3:00 PM')]),
    [{ start: '07:00', end: '09:00' }, { start: '10:00', end: '13:00' }, { start: '15:00', end: '22:00' }],
  );
  assert.deepEqual(freeWindows([parseBookedLine('6:00 AM – 11:00 PM')]), []);
});

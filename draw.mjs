import { randomInt } from 'node:crypto';

function shuffle(values) {
  for (let index = values.length - 1; index > 0; index--) {
    const other = randomInt(index + 1);
    [values[index], values[other]] = [values[other], values[index]];
  }
  return values;
}

export class DrawError extends Error {}

export function draw(participants, exclusions = []) {
  const roster = new Set(participants);
  if (roster.size < 2 || roster.size !== participants.length) {
    throw new DrawError('The draw needs at least two distinct active participants.');
  }
  const blocked = new Map(participants.map(id => [id, new Set([id])]));
  for (const { giver, recipient } of exclusions) {
    if (giver === recipient || !roster.has(giver) || !roster.has(recipient)) {
      throw new DrawError('Every exclusion must connect two different active participants.');
    }
    blocked.get(giver).add(recipient);
  }
  if (!exclusions.length) {
    let recipients;
    do {
      recipients = shuffle([...participants]);
    } while (recipients.some((id, index) => id === participants[index]));
    return participants.map((giver, index) => [giver, recipients[index]]);
  }

  const choices = new Map(participants.map(id => [
    id, shuffle(participants.filter(recipient => !blocked.get(id).has(recipient)))
  ]));
  const ownership = new Map();
  for (const giver of shuffle([...participants])) {
    const queue = [giver];
    const via = new Map([[giver, null]]);
    const previous = new Map();
    let available;
    for (let index = 0; index < queue.length && available === undefined; index++) {
      const current = queue[index];
      for (const recipient of choices.get(current)) {
        if (previous.has(recipient)) continue;
        previous.set(recipient, current);
        const owner = ownership.get(recipient);
        if (owner === undefined) {
          available = recipient;
          break;
        }
        if (!via.has(owner)) {
          via.set(owner, recipient);
          queue.push(owner);
        }
      }
    }
    if (available === undefined) throw new DrawError('These exclusions make a complete draw impossible. Remove an exclusion and try again.');
    while (available !== null) {
      const owner = previous.get(available);
      ownership.set(available, owner);
      available = via.get(owner);
    }
  }
  return Array.from(ownership, ([recipient, giver]) => [giver, recipient]);
}
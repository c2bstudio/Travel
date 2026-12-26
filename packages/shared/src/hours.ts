// Reads the common forms of OpenStreetMap `opening_hours`. Anything else is "unknown": the app must
// never tell a traveller a place is open or closed when it is only guessing.
const DAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
type Range = [number, number]; // minutes from midnight; an end past 1440 runs into the next day

function days(text: string): number[] | undefined {
  const found: number[] = [];
  for (const part of text.split(",")) {
    if (part === "PH") continue; // shortcut: no holiday calendar, so see openAt for what a holiday rule can still answer
    const [from = "", to = from, extra] = part.split("-");
    const a = DAYS.indexOf(from), b = DAYS.indexOf(to);
    if (a < 0 || b < 0 || extra !== undefined) return undefined;
    for (let d = a; ; d = (d + 1) % 7) {
      found.push(d);
      if (d === b) break;
    }
  }
  return found;
}

function range(text: string): Range | undefined {
  const m = /^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/.exec(text);
  if (!m) return undefined;
  const [h1, m1, h2, m2] = m.slice(1).map(Number) as [number, number, number, number];
  if (h1 > 23 || h2 > 24 || m1 > 59 || m2 > 59) return undefined;
  const start = h1 * 60 + m1, end = h2 * 60 + m2;
  return [start, end > start ? end : end + 1440];
}

type Day = { times: Range[]; rule: number }; // which rule set the day: a later one also cancels a spill into it

function week(spec: string): { table: Day[]; holiday: Range[] } | undefined {
  const table: Day[] = DAYS.map(() => ({ times: [], rule: -1 }));
  let holiday: Range[] = []; // hours that also hold on public holidays, whatever the weekday
  const rules = spec.split(";").map((r) => r.trim()).filter(Boolean);
  if (!rules.length) return undefined;
  for (const [index, rule] of rules.entries()) {
    const m = /^(?:((?:Mo|Tu|We|Th|Fr|Sa|Su|PH)[A-Za-z,-]*)\s+)?(off|closed|[\d:, -]+)$/.exec(rule);
    if (!m) return undefined;
    const on = m[1] ? days(m[1]) : [0, 1, 2, 3, 4, 5, 6];
    if (!on) return undefined;
    // holidays that differ from ordinary days cannot be known without a calendar
    if (m[1]?.includes("PH") && (!on.length || m[2] === "off" || m[2] === "closed")) return undefined;
    const times = m[2] === "off" || m[2] === "closed" ? [] : m[2]!.split(",").map((t) => range(t.replace(/\s/g, "")));
    if (times.includes(undefined)) return undefined;
    // a later rule replaces holiday hours too, if it names holidays or covers every weekday
    if (m[1]?.includes("PH") || (holiday.length && new Set(on).size === 7)) holiday = times as Range[];
    for (const d of on) table[d] = { times: times as Range[], rule: index }; // a later rule replaces an earlier one
  }
  return { table, holiday };
}

/** True or false when the hours are understood, undefined otherwise. `utcOffsetMin` is the place's clock. */
export function openAt(spec: string | undefined, at: Date, utcOffsetMin = 330): boolean | undefined {
  if (!spec) return undefined;
  if (spec.trim() === "24/7") return true;
  const read = week(spec.trim());
  if (!read) return undefined;
  const { table, holiday } = read;
  const local = new Date(at.getTime() + utcOffsetMin * 60_000);
  const day = (local.getUTCDay() + 6) % 7;
  const minute = local.getUTCHours() * 60 + local.getUTCMinutes();
  const now = table[day]!, before = table[(day + 6) % 7]!;
  const today = now.times.some(([from, to]) => minute >= from && minute < to);
  const carried = before.rule >= now.rule && before.times.some(([, to]) => to > 1440 && minute < to - 1440);
  if (today || carried) return true;
  // no holiday calendar: at an hour a holiday would be open, "closed" is only a guess
  return holiday.some(([from, to]) => (minute >= from && minute < to) || minute < to - 1440) ? undefined : false;
}

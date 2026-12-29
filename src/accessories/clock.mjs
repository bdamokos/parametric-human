const tau = 2 * Math.PI;

// The time and date a watch shows. `time` is a Date, 'HH:MM' or 'HH:MM:SS',
// a date and time such as '2027-03-09T08:15', or { hours, minutes, seconds,
// day, weekday, month, year } (weekday 0 is Sunday). The result adds the
// angles of the hands, clockwise from twelve: hour, minute, second and day24
// for a hand that goes round once a day.
export function clock(time = '10:09:36') {
  let hours, minutes, seconds, day, weekday, month, year;
  if (typeof time === 'string' && /[-T]/.test(time)) time = new Date(time);
  if (time instanceof Date) {
    [hours, minutes, seconds] = [time.getHours(), time.getMinutes(), time.getSeconds()];
    [day, weekday, month, year] = [time.getDate(), time.getDay(), time.getMonth() + 1, time.getFullYear()];
  } else if (typeof time === 'string') {
    [hours, minutes, seconds = 0] = time.split(':').map(Number);
  } else ({ hours = 10, minutes = 9, seconds = 36, day, weekday, month, year } = time);
  if (![hours, minutes, seconds].every(Number.isFinite)) throw new Error('Unreadable watch time: ' + JSON.stringify(time));
  hours = (hours % 24 + 24) % 24;
  // Without a date, a watch shows Monday 28 December 2026.
  day ??= 28;
  weekday ??= 1;
  month ??= 12;
  year ??= 2026;
  const minute = tau * (minutes + seconds / 60) / 60, hour = tau * (hours % 12 + minutes / 60 + seconds / 3600) / 12;
  return { hours, minutes, seconds, day, weekday, month, year, hour, minute, second: tau * seconds / 60,
    day24: hour / 2 + (hours >= 12 ? tau / 2 : 0) };
}

// Set every watch under `root` (a figure's root, or one accessory) to `time`.
// `readings` replaces the other values a display shows, such as
// { battery: 64, heartRate: 71 }: each watch lists the ones it has. Leave it
// out to keep them.
export function setWatchTime(root, time, readings) {
  const now = clock(time);
  root.traverse(node => node.userData.setTime?.(now, readings));
}

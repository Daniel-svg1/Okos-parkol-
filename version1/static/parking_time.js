// A térkép, a foglalás és az adminoldal közös órája.
const parkingTimeZone = 'Europe/Bucharest';
const parkingClockFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: parkingTimeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});
const parkingDayFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: parkingTimeZone, day: 'numeric', month: 'long', year: 'numeric'
});

function bucharestClock(value) {
  const parts = Object.fromEntries(parkingClockFormat.formatToParts(new Date(value)).map(part => [part.type, part.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

function dayLabel(value) {
  return parkingDayFormat.format(new Date(value));
}

// Az időpontokból perceket számolunk a végidőhöz és az árhoz.
function minutes(value) {
  const [hours, mins] = value.split(':').map(Number);
  return hours * 60 + mins;
}

function timeFromMinutes(value) {
  const hour = String(Math.floor(value / 60)).padStart(2, '0');
  const minute = String(value % 60).padStart(2, '0');
  return `${hour}:${minute}`;
}

function setBookingEnd(input, midnight, value) {
  // A böngésző időmezője 23:59-ig tart, ezért éjfélhez jelölőnégyzetet használunk.
  midnight.checked = value === '24:00';
  input.value = midnight.checked ? '23:59' : value;
}

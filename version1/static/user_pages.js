// Ez a fájl kezeli az időpontválasztást és az aktív parkolás oldalt.
const userPage = document.body.dataset.userPage;
const message = document.querySelector('#user-message');
const messageText = document.querySelector('#user-message-text');
const signInLink = document.querySelector('#user-sign-in');
const refresh = document.querySelector('#user-refresh');
const money = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 2 });
let overview = null;
let loading = false;
let saving = false;
let serverOffset = 0;
let inputDay = null;
let startFollowsClock = true;
let useSuggestedEnd = true;
let nextBoundary = Infinity;
let lastMinute = '';

function node(tag, className, text) {
  const element = document.createElement(tag);
  element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

// A szerver órájához igazítjuk a kijelzett kezdőidőt.
function clock(value = Date.now() + serverOffset) {
  return bucharestClock(value);
}

function intervalLabel(booking) {
  const start = clock(booking.start_time), end = clock(booking.end_time);
  return start.time + ' – ' + (end.date !== start.date ? '24:00' : end.time);
}

function notify(text, error = false, signIn = false) {
  message.hidden = !text;
  message.classList.toggle('is-error', error);
  messageText.textContent = text;
  signInLink.hidden = !signIn;
}

function duration(value) {
  const mins = Math.max(0, Math.round(value));
  const hours = Math.floor(mins / 60), remainder = mins % 60;
  return [hours ? hours + (hours === 1 ? ' hour' : ' hours') : '',
    remainder ? remainder + (remainder === 1 ? ' minute' : ' minutes') : ''].filter(Boolean).join(' ') || '0 minutes';
}

function validOverview(data) {
  return data && Array.isArray(data.spaces) && Array.isArray(data.bookings)
    && data.timezone === parkingTimeZone && /^\d{4}-\d{2}-\d{2}$/.test(data.schedule_date)
    && Number.isFinite(Date.parse(data.server_time))
    && data.spaces.every(space => Number.isInteger(space.id) && typeof space.label === 'string'
      && typeof space.occupied === 'boolean' && Number.isFinite(space.hourly_rate) && Array.isArray(space.intervals))
    && data.bookings.every(booking => typeof booking.id === 'string'
      && ['confirmed', 'completed', 'cancelled'].includes(booking.status)
      && Number.isFinite(Date.parse(booking.start_time)) && Number.isFinite(Date.parse(booking.end_time)));
}

// Lekérjük a mai foglalásokat és a saját parkolásokat.
async function loadOverview(quiet = false) {
  if (loading) return false;
  loading = true;
  refresh.disabled = true;
  if (!quiet) notify('Loading your parking information…');
  updatePage();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  let success = false;
  try {
    const response = await fetch('/api/bookings', {
      credentials: 'same-origin', cache: 'no-store', signal: controller.signal
    });
    const data = await response.json();
    if (!response.ok) {
      const error = new Error('Loading failed');
      error.userMessage = data.error;
      error.signIn = response.status === 401;
      throw error;
    }
    if (!validOverview(data)) throw new Error('Invalid parking information');
    overview = data;
    serverOffset = Date.parse(data.server_time) - Date.now();
    document.querySelector('#data-source span').textContent = 'Parking data';
    notify('');
    success = true;
  } catch (error) {
    overview = null;
    document.querySelector('#data-source span').textContent = 'Unavailable';
    notify(error.userMessage || 'Your parking information could not be loaded. Please refresh.', true, error.signIn);
  } finally {
    clearTimeout(timeout);
    loading = false;
    refresh.disabled = saving;
    updatePage();
  }
  return success;
}

// A kiválasztott időszak akkor jó, ha most kezdődik vagy később, és ma véget ér.
function timeRange(current = clock()) {
  const start = document.querySelector('#booking-start').value;
  const end = document.querySelector('#booking-midnight').checked ? '24:00' : document.querySelector('#booking-end').value;
  return { start, end, valid: Boolean(overview && start && end && overview.schedule_date === current.date
    && start >= current.time && end > start && end <= '24:00') };
}

function freeUntil(space, start, currentTime = clock().time) {
  // A foglalás legkésőbb a következő foglalás kezdetéig tarthat.
  if (!space || !start || (space.occupied && start === currentTime)) return null;
  let latestEnd = '24:00';
  for (const interval of space.intervals) {
    const from = clock(interval.start_time);
    const to = clock(Math.ceil(Date.parse(interval.end_time) / 60000) * 60000);
    const reservedFrom = from.date < overview.schedule_date ? '00:00' : from.time;
    const reservedTo = to.date > overview.schedule_date ? '24:00' : to.time;
    if (reservedFrom <= start && start < reservedTo) return null;
    if (start < reservedFrom && reservedFrom < latestEnd) latestEnd = reservedFrom;
  }
  return latestEnd;
}

function spaceAvailable(space, range, currentTime) {
  const limit = range.valid ? freeUntil(space, range.start, currentTime) : null;
  return limit !== null && range.end <= limit;
}

function renderBooking(adjustEnd = true) {
  // Ez a rész csak a mezőket és a kiválasztott parkolóhelyet kezeli.
  const select = document.querySelector('#booking-space');
  const start = document.querySelector('#booking-start');
  const end = document.querySelector('#booking-end');
  const midnight = document.querySelector('#booking-midnight');
  const confirm = document.querySelector('#confirm-booking');
  const disabled = loading || saving || !overview;
  [select, start, midnight].forEach(field => { field.disabled = disabled; });
  end.disabled = disabled || midnight.checked;
  refresh.disabled = loading || saving;
  confirm.disabled = true;
  if (!overview) {
    const placeholder = node('option', '', 'Choose a space');
    placeholder.value = '';
    select.replaceChildren(placeholder);
    document.querySelector('#booking-label').textContent = '—';
    return;
  }
  const current = clock();
  if (inputDay !== overview.schedule_date) {
    inputDay = overview.schedule_date;
    startFollowsClock = true;
    useSuggestedEnd = true;
  }
  if (startFollowsClock) start.value = current.time;
  if (useSuggestedEnd && start.value) {
    setBookingEnd(end, midnight, timeFromMinutes(Math.min(1440, minutes(start.value) + 60)));
  }
  start.min = current.time;
  start.max = '23:59';
  document.querySelector('#booking-day').textContent = 'Today · ' + dayLabel(overview.server_time) + ' · Romanian time';
  let range = timeRange(current);
  const previous = Number(select.value || document.body.dataset.selectedSpace);
  const chosen = overview.spaces.find(space => space.id === previous)
    || overview.spaces.find(space => spaceAvailable(space, range, current.time)) || overview.spaces[0];
  const limit = freeUntil(chosen, range.start, current.time);
  if ((useSuggestedEnd || adjustEnd) && limit && range.end > limit) {
    setBookingEnd(end, midnight, limit);
    range = timeRange(current);
  }
  end.min = start.value;
  end.max = limit && limit !== '24:00' ? limit : '23:59';
  end.disabled = disabled || midnight.checked;
  end.hidden = midnight.checked;
  midnight.disabled = disabled || (!midnight.checked && limit !== '24:00');
  document.querySelector('#booking-midnight-value').hidden = !midnight.checked;
  select.replaceChildren();
  for (const space of overview.spaces) {
    const option = node('option', '', space.label + ' · ' + (spaceAvailable(space, range, current.time) ? 'Available' : 'Unavailable for this time'));
    option.value = String(space.id);
    select.append(option);
  }
  select.value = chosen ? String(chosen.id) : '';
  const available = range.valid && limit !== null && range.end <= limit;
  const enoughBalance = renderBookingSummary(chosen, range, available);
  renderSchedule(chosen);
  confirm.disabled = disabled || !available || !enoughBalance;
  confirm.firstChild.textContent = saving ? 'Paying and booking… ' : 'Pay and book ';
  document.querySelector('#space-help').textContent = bookingHelp(range, limit, current.time);
}

function bookingHelp(range, limit, currentTime) {
  if (range.start && range.start < currentTime) return 'This start time has passed. Choose the current time or a later one.';
  if (!range.valid) return 'Choose a valid time between now and midnight.';
  if (limit === null) return 'This space is unavailable at the selected start time.';
  if (limit !== '24:00') return `You can book this space until ${limit}. The next reservation starts then.`;
  return 'Available for your selected time.';
}

function renderBookingSummary(chosen, range, available) {
  // Külön rész mutatja az időt, a díjat és azt, hogy elég-e az egyenleg.
  document.querySelector('#booking-label').textContent = chosen ? chosen.label : '—';
  const badge = document.querySelector('#booking-availability');
  badge.className = 'status-badge ' + (available ? 'available' : 'occupied');
  badge.querySelector('span').textContent = available ? 'Available' : 'Unavailable';
  document.querySelector('#summary-date').textContent = dayLabel(overview.server_time);
  document.querySelector('#summary-time').textContent = range.start && range.end ? range.start + ' – ' + range.end : '—';
  document.querySelector('#summary-rate').textContent = chosen ? money.format(chosen.hourly_rate) + ' RON / hour' : '—';
  const mins = range.valid ? minutes(range.end) - minutes(range.start) : null;
  document.querySelector('#summary-duration').textContent = mins === null ? '—' : duration(mins);
  const price = chosen && mins !== null ? chosen.hourly_rate * mins / 60 : null;
  document.querySelector('#summary-total').textContent = price === null ? '—' : money.format(price) + ' RON';
  const total = price === null ? null : Math.round(price * 100);
  const balance = window.parkingWallet ? window.parkingWallet.balance : null;
  const balanceInBani = balance === null ? null : Math.round(balance * 100);
  const enough = balanceInBani !== null && total !== null && balanceInBani >= total;
  const walletNotice = document.querySelector('#booking-wallet-notice');
  walletNotice.classList.toggle('is-error', balance !== null && total !== null && !enough);
  walletNotice.textContent = balance === null ? 'Loading your balance…' : total === null ? 'Choose a space and a valid time.'
    : enough ? 'Your balance covers this booking.'
    : 'Not enough balance. Add ' + money.format((total - balanceInBani) / 100) + ' more lei to pay for this space.';
  return enough;
}

function renderSchedule(chosen) {
  // A kiválasztott hely már lefoglalt idősávjai.
  const schedule = document.querySelector('#space-schedule');
  schedule.replaceChildren();
  if (!chosen || !chosen.intervals.length) return;
  schedule.append(node('p', '', 'Already reserved today · ' + chosen.label));
  const intervals = node('div', 'interval-chips');
  for (const interval of chosen.intervals) intervals.append(node('span', '', intervalLabel(interval)));
  schedule.append(intervals);
}

function emptyCard(title, text) {
  const card = node('div', 'card empty-parking');
  card.append(node('span', 'empty-clock', '◷'), node('h3', '', title), node('p', '', text));
  return card;
}

function actionButton(text, action, booking, primary = false, disabled = false) {
  const button = node('button', primary ? 'primary-button user-action' : 'secondary-user-button', text);
  button.type = 'button';
  button.disabled = saving || loading || disabled;
  button.dataset.bookingId = booking.id;
  button.dataset.action = action;
  button.addEventListener('click', () => changeBooking(booking, action));
  return button;
}

function timer(value, kind, className = '') {
  const span = node('strong', className);
  span.dataset.timerAt = value;
  span.dataset.timerKind = kind;
  return span;
}

// Külön jeleníti meg a folyamatban lévő, jövőbeli és lezárt parkolást.
function renderActive() {
  const current = document.querySelector('#current-parking');
  const reservations = document.querySelector('#user-reservations');
  const history = document.querySelector('#user-history');
  current.replaceChildren(); reservations.replaceChildren(); history.replaceChildren();
  if (!overview) {
    ['user-active-count', 'user-upcoming-count', 'user-past-count'].forEach(id => { document.getElementById(id).textContent = '—'; });
    return;
  }
  const now = Date.now() + serverOffset;
  const running = overview.bookings.filter(b => b.status === 'confirmed' && !b.actual_end
    && Date.parse(b.start_time) <= now && Date.parse(b.end_time) > now);
  const waiting = overview.bookings.filter(b => b.status === 'confirmed' && !b.actual_end && Date.parse(b.start_time) > now)
    .sort((a, b) => Date.parse(a.start_time) - Date.parse(b.start_time));
  const closed = overview.bookings.filter(b => !running.includes(b) && !waiting.includes(b));
  document.querySelector('#user-active-count').textContent = running.length;
  document.querySelector('#user-upcoming-count').textContent = waiting.length;
  document.querySelector('#user-past-count').textContent = closed.length;
  for (const booking of running) {
    const card = node('article', 'card live-parking-card');
    card.dataset.bookingId = booking.id;
    const header = node('div', 'live-parking-heading');
    const text = node('div', '');
    text.append(node('span', 'status-badge available', 'Parking in progress'), node('h3', '', 'Space ' + booking.label));
    header.append(text, node('span', 'live-car', '🚗'));
    const time = node('div', 'live-timer');
    time.append(node('span', 'timer-caption', 'Time remaining'), timer(booking.end_time, 'remaining', 'session-countdown'));
    const details = node('div', 'live-details');
    const elapsed = node('p', ''); elapsed.append(node('span', '', 'Elapsed'), timer(booking.start_time, 'elapsed'));
    const until = node('p', ''); until.append(node('span', '', 'Reserved time'), node('strong', '', intervalLabel(booking)));
    const rate = node('p', ''); rate.append(node('span', '', 'Hourly rate'), node('strong', '', money.format(booking.hourly_rate) + ' RON / hour'));
    details.append(elapsed, until, rate);
    card.append(header, time, details, actionButton('Finish parking', 'finish', booking, true));
    current.append(card);
  }
  if (!running.length) current.append(emptyCard('No active parking', 'Bookings become active automatically at their start time.'));
  for (const booking of waiting) {
    const card = node('article', 'card reservation-ticket');
    card.dataset.bookingId = booking.id;
    if (new URLSearchParams(location.search).get('booking') === booking.id) card.classList.add('is-highlighted');
    const info = node('div', 'ticket-info');
    info.append(node('span', 'status-badge reserved', 'Reserved'),
      node('h3', '', 'Space ' + booking.label), node('p', '', dayLabel(booking.start_time) + ' · ' + intervalLabel(booking)));
    const estimate = node('div', 'ticket-estimate');
    estimate.append(node('span', '', 'Booking price'), node('strong', '', money.format(booking.estimated_total) + ' RON'));
    const actions = node('div', 'ticket-actions');
    const begins = node('p', 'ticket-begins', 'Starts automatically in ');
    begins.append(timer(booking.start_time, 'starts'));
    actions.append(begins, actionButton('Cancel booking', 'cancel', booking));
    card.append(info, estimate, actions);
    reservations.append(card);
  }
  if (!waiting.length) reservations.append(emptyCard('No upcoming reservations', 'Choose a space on the Booking page to make a new reservation.'));
  for (const booking of closed.slice(0, 20)) {
    const row = node('div', 'history-row');
    const info = node('div', '');
    info.append(node('strong', '', 'Space ' + booking.label), node('span', '', dayLabel(booking.start_time) + ' · ' + intervalLabel(booking)));
    const status = booking.status === 'confirmed' ? 'Ended' : booking.status === 'completed' ? 'Completed' : 'Cancelled';
    row.append(info, node('span', 'small-badge ' + (status === 'Completed' || status === 'Ended' ? 'available' : ''), status));
    history.append(row);
  }
  if (!closed.length) history.append(node('p', 'history-empty', 'Your completed and cancelled bookings will appear here.'));
  nextBoundary = Math.min(Infinity, ...overview.bookings.flatMap(b => [Date.parse(b.start_time), Date.parse(b.end_time)]).filter(value => value > now));
  updateTimers();
}

// A futó parkolás időmérője az aktuális időből számol.
function updateTimers() {
  const now = Date.now() + serverOffset;
  document.querySelectorAll('[data-timer-at]').forEach(element => {
    let difference = element.dataset.timerKind === 'elapsed' ? now - Date.parse(element.dataset.timerAt)
      : Date.parse(element.dataset.timerAt) - now;
    const overdue = element.dataset.timerKind === 'remaining' && difference < 0;
    difference = Math.max(0, Math.abs(difference));
    const seconds = Math.floor(difference / 1000);
    element.textContent = String(Math.floor(seconds / 3600)).padStart(2, '0') + ':'
      + String(Math.floor(seconds / 60) % 60).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0');
    element.classList.toggle('is-overdue', overdue);
    if (element.classList.contains('session-countdown')) element.previousElementSibling.textContent = overdue ? 'Reservation ended · overtime' : 'Time remaining';
  });
}

function updatePage() {
  refresh.disabled = loading || saving;
  if (userPage === 'booking') renderBooking();
  else renderActive();
}

// A módosítások mellé az űrlap ellenőrző kódját is elküldjük.
async function post(url, values) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(url, { method: 'POST', credentials: 'same-origin',
      body: new URLSearchParams({ csrf_token: document.body.dataset.csrf, ...values }), signal: controller.signal });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || payload.ok !== true) {
      const error = new Error('Parking action failed');
      error.userMessage = payload.error || 'The action could not be completed. Refresh the page and try again.';
      error.signIn = response.status === 401;
      throw error;
    }
    return payload;
  } finally { clearTimeout(timeout); }
}

// A végső idő- és fizetési ellenőrzést a szerver végzi.
async function createBooking(event) {
  event.preventDefault();
  if (saving || loading || !overview) return;
  const range = timeRange();
  const id = Number(document.querySelector('#booking-space').value);
  if (!spaceAvailable(overview.spaces.find(space => space.id === id), range)) return;
  saving = true; updatePage(); notify('Paying and saving your booking…');
  try {
    const result = await post('/api/bookings', { space_id: id, date: overview.schedule_date,
      start_time: range.start, end_time: range.end });
    location.href = '/active-parking?booking=' + encodeURIComponent(result.booking_id);
  } catch (error) {
    await loadOverview();
    if (window.parkingWallet) await window.parkingWallet.refresh();
    notify(error.userMessage || 'Connection interrupted. Check Active parking before trying again.', true, error.signIn);
    saving = false; updatePage();
  }
}

// A mentés után újra lekérjük a foglalásokat és az egyenleget.
async function changeBooking(booking, action) {
  if (saving || loading) return;
  saving = true; updatePage(); notify('Saving your parking information…');
  try {
    await post('/api/bookings/' + encodeURIComponent(booking.id) + '/' + action, {});
    const success = await loadOverview();
    if (window.parkingWallet) await window.parkingWallet.refresh();
    if (success) notify(action === 'start' ? 'Parking started.' : action === 'finish' ? 'Parking finished. Your space is now available.' : 'Booking cancelled.');
  } catch (error) {
    await loadOverview();
    notify(error.userMessage || 'Connection interrupted. Refresh to check the latest state.', true, error.signIn);
  } finally { saving = false; updatePage(); }
}

refresh.addEventListener('click', () => loadOverview());
window.addEventListener('wallet-updated', () => { if (userPage === 'booking') renderBooking(); });
if (userPage === 'booking') {
  document.querySelector('#booking-form').addEventListener('submit', createBooking);
  document.querySelector('#booking-space').addEventListener('change', () => renderBooking());
  const start = document.querySelector('#booking-start');
  const end = document.querySelector('#booking-end');
  start.addEventListener('input', () => { startFollowsClock = false; renderBooking(false); });
  start.addEventListener('change', () => {
    startFollowsClock = start.value === clock().time;
    renderBooking();
  });
  end.addEventListener('input', () => { useSuggestedEnd = false; renderBooking(false); });
  end.addEventListener('change', () => { useSuggestedEnd = false; renderBooking(); });
  document.querySelector('#booking-midnight').addEventListener('change', () => {
    useSuggestedEnd = false;
    renderBooking();
  });
}
const dialog = document.querySelector('#working-dialog');
document.querySelectorAll('[data-placeholder]').forEach(button => button.addEventListener('click', () => dialog.showModal()));
document.querySelector('.close-dialog').addEventListener('click', () => dialog.close());
setInterval(() => {
  if (!overview) return;
  if (userPage === 'active') {
    updateTimers();
    if (Date.now() + serverOffset >= nextBoundary && !saving && !loading) {
      renderActive();
      loadOverview(true);
    }
  } else if (clock().time !== lastMinute) {
    lastMinute = clock().time;
    if (clock().date !== overview.schedule_date && !saving && !loading) loadOverview();
    else renderBooking(false);
  }
}, 1000);
setInterval(() => {
  if (userPage === 'active' && !document.hidden && !saving && !loading) loadOverview(true);
}, 20000);
loadOverview();


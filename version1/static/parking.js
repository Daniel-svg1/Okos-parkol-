// A térkép gombjai és a kiválasztott hely ehhez az oldalhoz tartoznak.
const bookingButton = document.querySelector('#open-booking');
const dialog = document.querySelector('#working-dialog');
const lot = document.querySelector('#parking-lot');
const refreshButton = document.querySelector('#refresh-data');
const message = document.querySelector('#parking-message');
const messageText = document.querySelector('#parking-message-text');
const signInLink = document.querySelector('#parking-sign-in');
const sourceBadge = document.querySelector('#data-source');
const priceFormat = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 2 });
let spaces = [];
let selectedId = null;
let loading = false;
const isAdmin = document.body.dataset.admin === 'true';
const parkingUrl = document.body.dataset.parkingUrl;
const showSchedule = isAdmin || document.body.hasAttribute('data-parking-schedule');

// A parkoló autó és az aktív foglalás is foglalt helynek számít.
function spaceStatus(space) {
  return space.occupied || space.reserved ? 'occupied' : 'available';
}

function spaceIntervals(space) {
  return isAdmin ? space.reservations : space.intervals;
}

function showNotice() {
  dialog.showModal();
}

document.querySelectorAll('[data-placeholder]').forEach(button => {
  button.addEventListener('click', showNotice);
});
document.querySelectorAll('.close-dialog').forEach(button => {
  button.addEventListener('click', () => dialog.close());
});
dialog.addEventListener('click', event => {
  if (event.target === dialog) {
    const bounds = dialog.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close();
  }
});

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function lineIcon(path) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.7');
  svg.setAttribute('aria-hidden', 'true');
  const shape = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  shape.setAttribute('d', path);
  svg.append(shape);
  return svg;
}

// Kijelöli a helyet és frissíti a jobb oldali adatlapot.
function selectSpace(id) {
  const space = spaces.find(item => item.id === id);
  selectedId = space ? space.id : null;
  lot.querySelectorAll('[data-id]').forEach(button => {
    const selected = Number(button.dataset.id) === selectedId;
    button.classList.toggle('is-selected', selected);
    button.setAttribute('aria-pressed', String(selected));
  });
  document.querySelector('#selected-label').textContent = space ? space.label : '—';
  document.querySelector('#map-selection').textContent = space ? `${space.label} selected` : 'No space selected';
  const badge = document.querySelector('#selected-status');
  const status = space ? spaceStatus(space) : '';
  badge.className = `status-badge ${status}`;
  badge.querySelector('span').textContent = space ? status[0].toUpperCase() + status.slice(1) : 'No selection';
  document.querySelector('#selected-description').textContent = space
    ? (status === 'occupied' ? 'Currently occupied' : 'Available to book') : 'Select a parking space';
  document.querySelector('#selected-rate').textContent = space ? priceFormat.format(space.hourly_rate) : '—';
  if (bookingButton) bookingButton.disabled = !space;
  if (!isAdmin) {
    document.querySelector('#selection-note').textContent = space
      ? (status === 'occupied' ? 'Currently occupied. You can choose a later time on the Booking page.' : 'Choose your start and end time on the next page.')
      : 'Choose a space to view its details.';
  }
  document.dispatchEvent(new CustomEvent('parking:selection', { detail: space || null }));
}

function reservationTime(value, day, overflow) {
  const time = bucharestClock(value);
  return time.date === day ? time.time : overflow;
}

// A jövőbeli idősávok egérrel, billentyűzettel és koppintással is megnyithatók.
function reservationDropdown(space, upcoming, day) {
  const details = element('details', 'space-reservations');
  const summary = element('summary', '', 'Reserved');
  summary.setAttribute('aria-label', `Reservations today for ${space.label}`);
  const list = element('ul', 'space-reservation-list');
  for (const interval of upcoming) {
    const start = reservationTime(interval.start_time, day, '00:00');
    const end = reservationTime(interval.end_time, day, '24:00');
    list.append(element('li', '', `${start} – ${end}`));
  }
  details.append(summary, list);
  let openedByHover = false;
  details.addEventListener('pointerenter', event => {
    if (event.pointerType !== 'mouse' || details.open) return;
    details.open = true;
    openedByHover = true;
  });
  details.addEventListener('pointerleave', event => {
    if (event.pointerType !== 'mouse' || !openedByHover) return;
    details.open = false;
    openedByHover = false;
  });
  summary.addEventListener('click', event => {
    if (!openedByHover) return;
    event.preventDefault();
    openedByHover = false;
  });
  details.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    details.open = false;
    openedByHover = false;
  });
  return details;
}

// Kirajzolja a helyeket térképsorokba, majd frissíti a két számlálót.
function renderSpaces(rows, day, now) {
  const previousId = selectedId;
  spaces = rows;
  const content = document.createDocumentFragment();
  const strip = element('div', 'green-strip');
  strip.setAttribute('aria-hidden', 'true');
  content.append(strip);
  const levels = [...new Set(rows.map(space => space.map_y))];
  levels.forEach((level, index) => {
    if (index > 0) {
      const driveway = element('div', 'driveway');
      driveway.setAttribute('aria-hidden', 'true');
      driveway.append(element('span', '', 'IN'), element('span', 'lane-line'),
        lineIcon('M4 12h16m-6-6 6 6-6 6'), element('span', 'lane-line'), element('span', '', 'OUT'));
      content.append(driveway);
    }
    const row = element('div', 'parking-row');
    rows.filter(space => space.map_y === level).forEach(space => {
      const status = spaceStatus(space);
      const button = element('button', `parking-space ${status}`);
      button.type = 'button';
      button.dataset.id = space.id;
      button.dataset.space = space.label;
      button.dataset.status = status;
      button.setAttribute('aria-label', `${space.label}, ${status}`);
      button.setAttribute('aria-pressed', 'false');
      button.append(element('span', 'space-label', space.label));
      const symbol = status === 'occupied' ? element('span', 'car-emoji', '🚗') : lineIcon('m5 12 4 4L19 6');
      symbol.setAttribute('aria-hidden', 'true');
      button.append(symbol);
      button.addEventListener('click', () => selectSpace(space.id));
      const upcoming = showSchedule ? spaceIntervals(space).filter(interval => Date.parse(interval.start_time) > now) : [];
      const spot = upcoming.length ? element('div', 'parking-spot') : button;
      if (spot !== button) {
        spot.dataset.column = space.map_x;
        spot.append(button, reservationDropdown(space, upcoming, day));
      }
      spot.style.gridColumn = String(space.map_x);
      row.append(spot);
    });
    content.append(row);
  });
  lot.replaceChildren(rows.length ? content : document.createDocumentFragment());
  const occupiedCount = rows.filter(space => spaceStatus(space) === 'occupied').length;
  document.querySelector('#available-count').textContent = rows.length - occupiedCount;
  document.querySelector('#occupied-count').textContent = occupiedCount;
  document.querySelector('#space-count').textContent = `${rows.length} ${rows.length === 1 ? 'space' : 'spaces'}`;
  const selected = rows.find(space => space.id === previousId) || rows.find(space => space.label === 'A3')
    || rows.find(space => spaceStatus(space) === 'available') || rows[0];
  selectSpace(selected ? selected.id : null);
}

// Csak ellenőrzött térképadatot jelenítünk meg.
function validPayload(payload) {
  const fetchedAt = payload?.fetched_at ?? payload?.server_time;
  if (!payload || !Array.isArray(payload.spaces) || !['local_demo', 'supabase'].includes(payload.source)
      || typeof fetchedAt !== 'string' || Number.isNaN(Date.parse(fetchedAt))) return false;
  if (showSchedule && !/^\d{4}-\d{2}-\d{2}$/.test(payload.schedule_date)) return false;
  const ids = new Set(), labels = new Set(), coordinates = new Set();
  return payload.spaces.every(space => {
    if (!space || !Number.isInteger(space.id) || space.id < 1
        || typeof space.label !== 'string' || !space.label.trim() || space.label.length > 10
        || typeof space.occupied !== 'boolean' || typeof space.hourly_rate !== 'number'
        || !Number.isFinite(space.hourly_rate) || space.hourly_rate < 0 || space.hourly_rate > 999999.99
        || !Number.isInteger(space.map_x) || space.map_x < 1 || space.map_x > 6
        || !Number.isInteger(space.map_y) || space.map_y < 1 || space.map_y > 99
        || (space.reserved !== undefined && typeof space.reserved !== 'boolean')
        || (space.reserved && (typeof space.reserved_until !== 'string'
          || Number.isNaN(Date.parse(space.reserved_until))))) return false;
    if (showSchedule) {
      const intervals = spaceIntervals(space);
      if (!Array.isArray(intervals) || !intervals.every(interval => interval
        && Date.parse(interval.start_time) < Date.parse(interval.end_time))) return false;
    }
    const coordinate = `${space.map_x},${space.map_y}`;
    if (ids.has(space.id) || labels.has(space.label) || coordinates.has(coordinate)) return false;
    ids.add(space.id);
    labels.add(space.label);
    coordinates.add(coordinate);
    return true;
  });
}

function mapInUse() {
  return lot.contains(document.activeElement) || Boolean(lot.querySelector('details[open]'))
    || document.body.matches('.is-saving, .is-dragging');
}

// A Flask útvonaláról jönnek a helyek. Hálózati hiba esetén üzenetet mutatunk.
async function loadSpaces(quiet = false) {
  if (loading) return false;
  let success = false;
  loading = true;
  refreshButton.disabled = true;
  lot.setAttribute('aria-busy', 'true');
  document.dispatchEvent(new Event('parking:loading'));
  if (!quiet) message.hidden = false;
  message.classList.remove('is-error');
  messageText.textContent = 'Loading parking spaces…';
  signInLink.hidden = true;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(parkingUrl, {
      credentials: 'same-origin', cache: 'no-store', signal: controller.signal
    });
    const payload = await response.json();
    if (!response.ok) {
      const error = new Error('Parking request failed');
      error.userMessage = typeof payload.error === 'string' ? payload.error.slice(0, 200) : '';
      error.signIn = response.status === 401;
      throw error;
    }
    if (!validPayload(payload)) throw new Error('Invalid parking response');
    if (quiet && mapInUse()) return false;
    const fetched = new Date(payload.fetched_at ?? payload.server_time);
    document.dispatchEvent(new CustomEvent('parking:data', { detail: payload }));
    renderSpaces([...payload.spaces].sort((a, b) => a.map_y - b.map_y || a.map_x - b.map_x), payload.schedule_date, fetched.getTime());
    message.hidden = payload.spaces.length > 0;
    messageText.textContent = 'No parking spaces are available to display yet.';
    sourceBadge.querySelector('span').textContent = payload.source === 'local_demo' ? 'Local demo' : 'Parking data';
    sourceBadge.title = payload.source === 'local_demo' ? 'Sample data from a local database' : 'Parking data from the database';
    document.querySelector('[data-display-date]').textContent = fetched.toLocaleDateString('en-GB', {
      day: 'numeric', month: 'long', year: 'numeric', ...(showSchedule ? { timeZone: parkingTimeZone } : {})
    });
    document.querySelector('#last-refreshed').textContent = `Updated ${fetched.toLocaleTimeString('en-GB', showSchedule ? { timeZone: parkingTimeZone } : {})}`;
    success = true;
  } catch (error) {
    spaces = [];
    lot.replaceChildren();
    selectSpace(null);
    ['available-count', 'occupied-count'].forEach(id => {
      document.getElementById(id).textContent = '—';
    });
    document.querySelector('#space-count').textContent = '— spaces';
    document.querySelector('#last-refreshed').textContent = 'Not refreshed';
    sourceBadge.querySelector('span').textContent = 'Unavailable';
    message.hidden = false;
    message.classList.add('is-error');
    messageText.textContent = error.name === 'AbortError' ? 'Parking data took too long to load. Please try again.'
      : error.userMessage || 'Parking data could not be loaded. Please try again.';
    signInLink.hidden = !error.signIn;
  } finally {
    clearTimeout(timeout);
    loading = false;
    refreshButton.disabled = false;
    lot.setAttribute('aria-busy', 'false');
    document.dispatchEvent(new Event('parking:ready'));
  }
  return success;
}

document.querySelector('[data-display-date]').textContent = new Date().toLocaleDateString('en-GB', {
  day: 'numeric', month: 'long', year: 'numeric'
});
refreshButton.addEventListener('click', () => loadSpaces());
if (bookingButton) bookingButton.addEventListener('click', () => {
  if (selectedId !== null) window.location.href = `/booking?space=${selectedId}`;
});
loadSpaces();
// A térkép időnként frissül. A lenyíló használata közben várunk.
if (showSchedule) setInterval(() => {
  if (!document.hidden && spaces.length && !mapInUse()) loadSpaces(true);
}, 30000);

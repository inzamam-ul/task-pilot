const messages = document.getElementById('messages');
const question = document.getElementById('question');
const sendButton = document.getElementById('ask');
const composer = document.getElementById('composer');
const assistantState = document.getElementById('assistant-state');
const planCard = document.getElementById('plan-card');
const convoList = document.getElementById('convos');
const toast = document.getElementById('toast');
const sidebar = document.getElementById('sidebar');
const mobileScrim = document.getElementById('mobile-scrim');

let conversationId = null;
let sending = false;
let isAuthenticated = false;
let toastTimer;
let calendarMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
let selectedCalendarDate = localDateKey(new Date());
let calendarView = 'month';
let calendarEvents = [];
let editingEventId = null;

function icon(name, className = 'icon') {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', className);
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#icon-${name}`);
  svg.appendChild(use);
  return svg;
}

function setAssistantState(text, state = 'ready') {
  assistantState.replaceChildren();
  const dot = document.createElement('span');
  dot.className = 'online-indicator';
  dot.setAttribute('aria-hidden', 'true');
  assistantState.append(dot, document.createTextNode(text));
  assistantState.classList.toggle('is-busy', state === 'busy');
  assistantState.classList.toggle('is-error', state === 'error');
}

function showToast(message, type = 'info') {
  window.clearTimeout(toastTimer);
  toast.textContent = message;
  toast.classList.toggle('error', type === 'error');
  toast.classList.add('visible');
  toastTimer = window.setTimeout(() => toast.classList.remove('visible'), 4200);
}

async function loadAuthStatus() {
  const statusLabel = document.getElementById('calendar-status');
  const navLabel = document.getElementById('calendar-nav-label');
  const profileAvatar = document.getElementById('profile-avatar');
  const profileName = document.getElementById('profile-name');
  const profileDetail = document.getElementById('profile-detail');
  const profileSignin = document.getElementById('profile-signin');
  const profileSignout = document.getElementById('profile-signout');
  const calendarLink = document.getElementById('calendar-connect-link');
  const calendarButton = document.getElementById('calendar-button');
  const calendarButtonLabel = document.getElementById('calendar-button-label');
  const workspaceContent = document.getElementById('workspace-content');
  const loginScreen = document.getElementById('login-screen');
  const demoLoginCard = document.getElementById('demo-login-card');
  const recentSection = document.getElementById('recent-section');
  const newChatButton = document.getElementById('new-chat');
  try {
    const demoResponse = await fetch('/api/auth/demo');
    if (!demoResponse.ok) throw new Error(`Demo account status request failed (${demoResponse.status})`);
    const demoConfig = await demoResponse.json();
    const response = await fetch('/api/auth/google/status');
    if (!response.ok) throw new Error(`Sign-in status request failed (${response.status})`);
    const status = await response.json();

    isAuthenticated = Boolean(status.authenticated);
    workspaceContent.hidden = !isAuthenticated;
    loginScreen.hidden = isAuthenticated;
    recentSection.hidden = !isAuthenticated;
    newChatButton.disabled = !isAuthenticated;
    statusLabel.classList.remove('is-connected', 'is-error');

    if (!isAuthenticated) {
      demoLoginCard.hidden = !demoConfig.enabled;
      if (demoConfig.enabled) {
        document.getElementById('demo-email').textContent = demoConfig.email;
        document.getElementById('demo-password').textContent = demoConfig.password;
      }
      statusLabel.textContent = 'Sign in required';
      navLabel.textContent = 'My calendar';
      calendarButtonLabel.textContent = 'My calendar';
      calendarLink.href = '/api/auth/google/login';
      calendarButton.href = '/api/auth/google/login';
      profileAvatar.textContent = 'TP';
      profileName.textContent = 'Not signed in';
      profileDetail.textContent = 'Sign in to your workspace';
      profileSignin.hidden = false;
      profileSignout.hidden = true;
      return false;
    }

    demoLoginCard.hidden = true;
    profileSignin.hidden = true;
    profileSignout.hidden = false;
    calendarLink.href = '#calendar';
    calendarButton.href = '#calendar';
    calendarButtonLabel.textContent = 'My calendar';
    const user = status.user || {};
    const displayName = user.name || user.email || 'Google account';
    profileName.textContent = displayName;
    profileDetail.textContent = user.email || 'Signed in with Google';
    profileAvatar.textContent = getInitials(displayName);

    const pictureUrl = safeProfilePicture(user.picture);
    if (pictureUrl) {
      const image = document.createElement('img');
      image.src = pictureUrl;
      image.alt = '';
      image.referrerPolicy = 'no-referrer';
      image.addEventListener(
        'error',
        () => {
          profileAvatar.replaceChildren(document.createTextNode(getInitials(displayName)));
        },
        { once: true },
      );
      profileAvatar.replaceChildren(image);
    }

    statusLabel.textContent = 'Private calendar';
    statusLabel.classList.add('is-connected');
    navLabel.textContent = 'My calendar';
    return true;
  } catch (error) {
    statusLabel.textContent = 'Status unavailable';
    statusLabel.classList.remove('is-connected');
    statusLabel.classList.add('is-error');
    isAuthenticated = false;
    workspaceContent.hidden = true;
    loginScreen.hidden = false;
    demoLoginCard.hidden = true;
    recentSection.hidden = true;
    newChatButton.disabled = true;
    navLabel.textContent = 'My calendar';
    profileAvatar.textContent = 'TP';
    profileName.textContent = 'Not signed in';
    profileDetail.textContent = 'Sign in to your workspace';
    profileSignin.hidden = false;
    profileSignout.hidden = true;
    calendarLink.href = '#calendar';
    calendarButton.href = '/api/auth/google/login';
    calendarButtonLabel.textContent = 'Sign in';
    showToast(error instanceof Error ? error.message : 'Could not check calendar status.', 'error');
    return false;
  }
}

function getInitials(value) {
  return value
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase();
}

function safeProfilePicture(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

function localDateKey(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function dateFromKey(value) {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year, month - 1, day);
}

function shiftDateKey(value, days) {
  const date = dateFromKey(value);
  date.setDate(date.getDate() + days);
  return localDateKey(date);
}

function eventOccursOnDate(event, dateKey) {
  if (event.allDay) {
    const startDate = event.startAt.slice(0, 10);
    const endDate = event.endAt.slice(0, 10);
    return dateKey >= startDate && dateKey < endDate;
  }
  const dayStart = dateFromKey(dateKey);
  const dayEnd = new Date(dayStart);
  dayEnd.setDate(dayEnd.getDate() + 1);
  const start = new Date(event.startAt);
  const end = new Date(event.endAt);
  return start < dayEnd && end > dayStart;
}

function formatEventTime(event) {
  if (event.allDay) return 'All day';
  const start = new Date(event.startAt);
  const end = new Date(event.endAt);
  const timeFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
  return `${timeFormat.format(start)} – ${timeFormat.format(end)}`;
}

function getCalendarRange() {
  const selected = dateFromKey(selectedCalendarDate);
  if (calendarView === 'day') return { start: selected, count: 1 };
  if (calendarView === 'week') {
    const start = new Date(selected);
    start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
    return { start, count: 7 };
  }
  const first = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), 1);
  const start = new Date(first);
  start.setDate(first.getDate() - ((first.getDay() + 6) % 7));
  return { start, count: 42 };
}

async function loadCalendarMonth() {
  const { start, count } = getCalendarRange();
  const gridEnd = new Date(start);
  gridEnd.setDate(gridEnd.getDate() + count - 1);
  const from = localDateKey(start);
  const to = localDateKey(gridEnd);
  const heading = document.getElementById('calendar-month-label');
  if (calendarView === 'day') {
    heading.textContent = new Intl.DateTimeFormat(undefined, {
      weekday: 'long', month: 'long', day: 'numeric', year: 'numeric',
    }).format(start);
  } else if (calendarView === 'week') {
    heading.textContent = new Intl.DateTimeFormat(undefined, {
      month: 'short', day: 'numeric', year: 'numeric',
    }).formatRange(start, gridEnd);
  } else {
    heading.textContent = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' }).format(calendarMonth);
  }
  document.querySelectorAll('[data-calendar-view]').forEach((button) => {
    button.classList.toggle('is-active', button.dataset.calendarView === calendarView);
  });
  document.querySelector('.calendar-weekdays').hidden = calendarView !== 'month';
  document.getElementById('calendar-days').hidden = calendarView !== 'month';
  document.getElementById('calendar-time-grid').hidden = calendarView === 'month';
  const eventsContainer = document.getElementById('calendar-event-list');
  eventsContainer.replaceChildren(Object.assign(document.createElement('p'), {
    className: 'calendar-empty',
    textContent: 'Loading events…',
  }));
  try {
    const response = await fetch(`/api/calendar/events?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
    const result = await response.json().catch(() => null);
    if (!response.ok) throw new Error(getErrorMessage(result, 'Could not load calendar events.'));
    calendarEvents = Array.isArray(result) ? result : [];
    renderCalendarDays(start, count);
    if (calendarView !== 'month') renderCalendarTimeGrid(start, count);
    renderSelectedDateEvents();
  } catch (error) {
    eventsContainer.replaceChildren();
    showToast(error instanceof Error ? error.message : 'Could not load calendar events.', 'error');
  }
}

function getTimeGridBounds(gridStart, dayCount) {
  let startHour = 9;
  let endHour = 18;
  for (let dayIndex = 0; dayIndex < dayCount; dayIndex++) {
    const date = new Date(gridStart);
    date.setDate(gridStart.getDate() + dayIndex);
    const dayStart = new Date(date);
    const dayEnd = new Date(date);
    dayEnd.setDate(dayEnd.getDate() + 1);
    for (const event of calendarEvents) {
      if (event.allDay || !eventOccursOnDate(event, localDateKey(date))) continue;
      const eventStart = new Date(event.startAt);
      const eventEnd = new Date(event.endAt);
      const visibleStart = eventStart > dayStart ? eventStart : dayStart;
      const visibleEnd = eventEnd < dayEnd ? eventEnd : dayEnd;
      const startMinutes = visibleStart.getHours() * 60 + visibleStart.getMinutes();
      const endMinutes = visibleEnd.getTime() === dayEnd.getTime()
        ? 24 * 60
        : visibleEnd.getHours() * 60 + visibleEnd.getMinutes();
      startHour = Math.min(startHour, Math.floor(startMinutes / 60));
      endHour = Math.max(endHour, Math.ceil(endMinutes / 60));
    }
  }
  return { startHour, endHour };
}

function renderCalendarTimeGrid(gridStart, dayCount) {
  const grid = document.getElementById('calendar-time-grid');
  const content = document.createElement('div');
  const heading = document.createElement('div');
  const body = document.createElement('div');
  const dayColumns = document.createElement('div');
  const timeLabels = document.createElement('div');
  const todayKey = localDateKey(new Date());
  const { startHour, endHour } = getTimeGridBounds(gridStart, dayCount);
  const hourCount = endHour - startHour;
  const columns = `50px repeat(${dayCount}, minmax(0, 1fr))`;
  const rangeStart = startHour * 60;
  const rangeEnd = endHour * 60;

  grid.dataset.view = calendarView;
  content.className = 'calendar-time-grid-content';
  heading.className = 'calendar-time-grid-heading';
  heading.style.gridTemplateColumns = columns;
  body.className = 'calendar-time-grid-body';
  body.style.gridTemplateColumns = columns;
  dayColumns.className = 'calendar-time-grid-days';
  dayColumns.style.gridTemplateColumns = `repeat(${dayCount}, minmax(0, 1fr))`;
  timeLabels.className = 'calendar-time-labels';
  timeLabels.style.setProperty('--time-grid-hour-count', String(hourCount));

  const gutter = document.createElement('span');
  gutter.className = 'calendar-time-gutter';
  heading.appendChild(gutter);
  for (let index = 0; index < dayCount; index++) {
    const date = new Date(gridStart);
    date.setDate(gridStart.getDate() + index);
    const key = localDateKey(date);
    const dayHeader = document.createElement('div');
    dayHeader.className = 'calendar-time-day-heading';
    dayHeader.classList.toggle('is-today', key === todayKey);
    const weekday = document.createElement('span');
    weekday.textContent = new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(date);
    const dayNumber = document.createElement('strong');
    dayNumber.textContent = String(date.getDate());
    dayHeader.append(weekday, dayNumber);
    heading.appendChild(dayHeader);
  }

  const allDayLabel = document.createElement('span');
  allDayLabel.className = 'calendar-time-allday-label';
  allDayLabel.textContent = 'All day';
  heading.appendChild(allDayLabel);
  for (let index = 0; index < dayCount; index++) {
    const date = new Date(gridStart);
    date.setDate(gridStart.getDate() + index);
    const dateKey = localDateKey(date);
    const allDayCell = document.createElement('div');
    allDayCell.className = 'calendar-time-allday-cell';
    const allDayEvents = calendarEvents.filter((event) => event.allDay && eventOccursOnDate(event, dateKey));
    for (const event of allDayEvents) {
      const eventLabel = document.createElement('span');
      eventLabel.className = 'calendar-time-allday-event';
      eventLabel.textContent = event.title;
      eventLabel.title = event.title;
      allDayCell.appendChild(eventLabel);
    }
    heading.appendChild(allDayCell);
  }

  for (let hour = startHour; hour < endHour; hour++) {
    const label = document.createElement('span');
    label.className = 'calendar-time-label';
    label.textContent = new Intl.DateTimeFormat(undefined, { hour: 'numeric' })
      .format(new Date(2000, 0, 1, hour));
    timeLabels.appendChild(label);
  }

  for (let index = 0; index < dayCount; index++) {
    const date = new Date(gridStart);
    date.setDate(gridStart.getDate() + index);
    const dateKey = localDateKey(date);
    const dayColumn = document.createElement('div');
    dayColumn.className = 'calendar-time-day';
    dayColumn.classList.toggle('is-today', dateKey === todayKey);
    dayColumn.style.setProperty('--time-grid-hour-count', String(hourCount));

    const segments = calendarEvents
      .filter((event) => !event.allDay && eventOccursOnDate(event, dateKey))
      .map((event) => {
        const eventStart = new Date(event.startAt);
        const eventEnd = new Date(event.endAt);
        const dayStart = new Date(date);
        const dayEnd = new Date(date);
        dayEnd.setDate(dayEnd.getDate() + 1);
        const visibleStart = eventStart > dayStart ? eventStart : dayStart;
        const visibleEnd = eventEnd < dayEnd ? eventEnd : dayEnd;
        const startMinutes = visibleStart.getHours() * 60 + visibleStart.getMinutes();
        const endMinutes = visibleEnd.getTime() === dayEnd.getTime()
          ? 24 * 60
          : visibleEnd.getHours() * 60 + visibleEnd.getMinutes();
        return { event, startMinutes, endMinutes };
      })
      .sort((a, b) => a.startMinutes - b.startMinutes || a.endMinutes - b.endMinutes);
    const laneEnds = [];
    for (const segment of segments) {
      let lane = laneEnds.findIndex((laneEnd) => laneEnd <= segment.startMinutes);
      if (lane === -1) lane = laneEnds.length;
      laneEnds[lane] = segment.endMinutes;
      segment.lane = lane;
    }
    const laneCount = Math.max(1, laneEnds.length);

    for (const segment of segments) {
      const eventBlock = document.createElement('article');
      const time = document.createElement('time');
      const title = document.createElement('strong');
      const start = new Date(segment.event.startAt);
      const clippedStart = Math.max(segment.startMinutes, rangeStart);
      const clippedEnd = Math.min(segment.endMinutes, rangeEnd);
      const top = ((clippedStart - rangeStart) / 60) * 48;
      const height = Math.max(24, ((clippedEnd - clippedStart) / 60) * 48 - 3);
      eventBlock.className = 'calendar-time-event';
      eventBlock.style.top = `${top}px`;
      eventBlock.style.height = `${height}px`;
      eventBlock.style.left = `calc(${(segment.lane / laneCount) * 100}% + 2px)`;
      eventBlock.style.width = `calc(${100 / laneCount}% - 4px)`;
      eventBlock.title = `${segment.event.title} · ${formatEventTime(segment.event)}`;
      time.textContent = new Intl.DateTimeFormat(undefined, {
        hour: 'numeric',
        minute: '2-digit',
      }).format(start);
      title.textContent = segment.event.title;
      eventBlock.append(time, title);
      dayColumn.appendChild(eventBlock);
    }
    dayColumns.appendChild(dayColumn);
  }

  body.append(timeLabels, dayColumns);
  content.append(heading, body);
  grid.replaceChildren(content);
}

function renderCalendarDays(gridStart, dayCount) {
  const days = document.getElementById('calendar-days');
  const today = localDateKey(new Date());
  days.dataset.view = calendarView;
  days.replaceChildren();
  for (let index = 0; index < dayCount; index++) {
    const date = new Date(gridStart);
    date.setDate(gridStart.getDate() + index);
    const key = localDateKey(date);
    const button = document.createElement('button');
    button.className = 'calendar-day';
    button.type = 'button';
    button.setAttribute('role', 'gridcell');
    button.setAttribute('aria-label', new Intl.DateTimeFormat(undefined, {
      weekday: 'long', month: 'long', day: 'numeric', year: 'numeric',
    }).format(date));
    button.classList.toggle('is-outside', date.getMonth() !== calendarMonth.getMonth());
    button.classList.toggle('is-today', key === today);
    button.classList.toggle('is-selected', key === selectedCalendarDate);
    const number = document.createElement('span');
    number.className = 'calendar-day-number';
    number.textContent = String(date.getDate());
    button.appendChild(number);

    const dayEvents = calendarEvents.filter((event) => eventOccursOnDate(event, key));
    if (dayEvents.length) {
      const marker = document.createElement('span');
      marker.className = 'calendar-day-marker';
      marker.textContent = String(dayEvents.length);
      marker.setAttribute('aria-label', `${dayEvents.length} event${dayEvents.length === 1 ? '' : 's'}`);
      button.appendChild(marker);
    }

    button.addEventListener('click', () => {
      selectedCalendarDate = key;
      calendarMonth = new Date(date.getFullYear(), date.getMonth(), 1);
      void loadCalendarMonth();
    });
    days.appendChild(button);
  }
}

function renderSelectedDateEvents() {
  const selected = dateFromKey(selectedCalendarDate);
  const selectedDateLabel = document.getElementById('calendar-selected-date');
  selectedDateLabel.textContent = calendarView === 'week'
    ? 'Events this week'
    : new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' }).format(selected);
  const list = document.getElementById('calendar-event-list');
  list.replaceChildren();
  if (calendarView === 'week') {
    const { start } = getCalendarRange();
    let foundEvents = false;
    for (let index = 0; index < 7; index++) {
      const date = new Date(start);
      date.setDate(start.getDate() + index);
      const dateKey = localDateKey(date);
      const events = calendarEvents.filter((event) => eventOccursOnDate(event, dateKey));
      if (!events.length) continue;
      foundEvents = true;
      const group = document.createElement('section');
      group.className = 'calendar-agenda-day';
      const heading = document.createElement('h3');
      heading.textContent = new Intl.DateTimeFormat(undefined, {
        weekday: 'long', month: 'short', day: 'numeric',
      }).format(date);
      group.appendChild(heading);
      for (const event of events) group.appendChild(createCalendarEventCard(event));
      list.appendChild(group);
    }
    if (!foundEvents) {
      const empty = document.createElement('p');
      empty.className = 'calendar-empty';
      empty.textContent = 'No events this week.';
      list.appendChild(empty);
    }
    return;
  }
  const events = calendarEvents.filter((event) => eventOccursOnDate(event, selectedCalendarDate));
  if (!events.length) {
    const empty = document.createElement('p');
    empty.className = 'calendar-empty';
    empty.textContent = 'No events on this day.';
    list.appendChild(empty);
    return;
  }
  for (const event of events) list.appendChild(createCalendarEventCard(event));
}

function createCalendarEventCard(event) {
  const card = document.createElement('article');
  card.className = 'calendar-event';
  const eventTime = document.createElement('time');
  eventTime.className = 'calendar-event-time';
  eventTime.textContent = formatEventTime(event);
  const title = document.createElement('h3');
  title.textContent = event.title;
  card.append(eventTime, title);
  if (event.location) {
    const location = document.createElement('p');
    location.className = 'calendar-event-meta';
    location.textContent = event.location;
    card.appendChild(location);
  }
  if (event.description) {
    const description = document.createElement('p');
    description.className = 'calendar-event-description';
    description.textContent = event.description;
    card.appendChild(description);
  }
  const actions = document.createElement('div');
  actions.className = 'calendar-event-actions';
  if (event.source === 'manual') {
    const edit = document.createElement('button');
    edit.className = 'quiet-button';
    edit.type = 'button';
    edit.textContent = 'Edit';
    edit.addEventListener('click', () => openEventForm(event));
    actions.appendChild(edit);
  }
  const remove = document.createElement('button');
  remove.className = 'quiet-button';
  remove.type = 'button';
  remove.textContent = 'Delete';
  remove.addEventListener('click', () => deleteCalendarEvent(event.id));
  actions.appendChild(remove);
  card.appendChild(actions);
  return card;
}

function openCalendarView(event) {
  event?.preventDefault();
  if (!isAuthenticated) {
    window.location.href = '/api/auth/google/login';
    return;
  }
  document.getElementById('assistant-view').hidden = true;
  document.getElementById('calendar-page').hidden = false;
  document.querySelector('.breadcrumbs strong').textContent = 'My calendar';
  document.querySelector('.primary-nav a[href="/"]').classList.remove('selected');
  document.getElementById('calendar-connect-link').classList.add('selected');
  closeSidebar();
  void loadCalendarMonth();
}

function openAssistantView() {
  document.getElementById('calendar-page').hidden = true;
  document.getElementById('assistant-view').hidden = false;
  document.querySelector('.breadcrumbs strong').textContent = 'Assistant';
  document.getElementById('calendar-connect-link').classList.remove('selected');
  document.querySelector('.primary-nav a[href="/"]').classList.add('selected');
}

function setEventFormDateTypes(allDay) {
  const start = document.getElementById('event-start');
  const end = document.getElementById('event-end');
  const type = allDay ? 'date' : 'datetime-local';
  start.type = type;
  end.type = type;
}

function localDateTimeValue(value) {
  const date = new Date(value);
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}

function openEventForm(event = null) {
  editingEventId = event?.id ?? null;
  const dialog = document.getElementById('event-dialog');
  const allDay = Boolean(event?.allDay);
  document.getElementById('event-save-another').hidden = Boolean(event);
  document.getElementById('event-form-title').textContent = event ? 'Edit event' : 'Add an event';
  document.getElementById('event-title').value = event?.title ?? '';
  document.getElementById('event-description').value = event?.description ?? '';
  document.getElementById('event-location').value = event?.location ?? '';
  document.getElementById('event-all-day').checked = allDay;
  setEventFormDateTypes(allDay);
  if (event) {
    const start = new Date(event.startAt);
    const end = new Date(event.endAt);
    if (allDay) {
      document.getElementById('event-start').value = event.startAt.slice(0, 10);
      document.getElementById('event-end').value = shiftDateKey(event.endAt.slice(0, 10), -1);
    } else {
      document.getElementById('event-start').value = localDateTimeValue(start);
      document.getElementById('event-end').value = localDateTimeValue(end);
    }
  } else {
    document.getElementById('event-start').value = allDay ? selectedCalendarDate : `${selectedCalendarDate}T09:00`;
    document.getElementById('event-end').value = allDay ? selectedCalendarDate : `${selectedCalendarDate}T10:00`;
  }
  dialog.showModal();
  document.getElementById('event-title').focus();
}

function closeEventForm() {
  const dialog = document.getElementById('event-dialog');
  if (dialog.open) dialog.close();
  document.getElementById('event-form').reset();
  setEventFormDateTypes(false);
  editingEventId = null;
}

async function saveCalendarEvent(event, addAnother = false) {
  event?.preventDefault();
  const form = document.getElementById('event-form');
  if (!form.reportValidity()) return;
  const wasEditing = Boolean(editingEventId);
  const allDay = document.getElementById('event-all-day').checked;
  const startValue = document.getElementById('event-start').value;
  const endValue = document.getElementById('event-end').value;
  let startAt = startValue;
  let endAt = endValue;
  if (allDay) {
    startAt = `${startValue}T00:00:00.000Z`;
    endAt = `${shiftDateKey(endValue, 1)}T00:00:00.000Z`;
  }
  const payload = {
    title: document.getElementById('event-title').value,
    description: document.getElementById('event-description').value,
    location: document.getElementById('event-location').value,
    startAt,
    endAt,
    allDay,
  };
  const endpoint = editingEventId
    ? `/api/calendar/events/${encodeURIComponent(editingEventId)}`
    : '/api/calendar/events';
  try {
    const response = await fetch(endpoint, {
      method: editingEventId ? 'PATCH' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const result = await response.json().catch(() => null);
    if (!response.ok) throw new Error(getErrorMessage(result, 'Could not save this event.'));
    const savedDate = allDay ? result.startAt.slice(0, 10) : localDateKey(new Date(result.startAt));
    selectedCalendarDate = savedDate;
    calendarMonth = new Date(new Date(result.startAt).getFullYear(), new Date(result.startAt).getMonth(), 1);
    if (addAnother && !wasEditing) {
      editingEventId = null;
      form.reset();
      setEventFormDateTypes(false);
      document.getElementById('event-form-title').textContent = 'Add an event';
      document.getElementById('event-save-another').hidden = false;
      document.getElementById('event-start').value = `${selectedCalendarDate}T09:00`;
      document.getElementById('event-end').value = `${selectedCalendarDate}T10:00`;
      document.getElementById('event-title').focus();
    } else {
      closeEventForm();
    }
    await loadCalendarMonth();
    showToast(wasEditing ? 'Event updated.' : 'Event added.');
  } catch (error) {
    showToast(error instanceof Error ? error.message : 'Could not save this event.', 'error');
  }
}

async function deleteCalendarEvent(id) {
  if (!window.confirm('Delete this calendar event?')) return;
  try {
    const response = await fetch(`/api/calendar/events/${encodeURIComponent(id)}`, { method: 'DELETE' });
    const result = await response.json().catch(() => null);
    if (!response.ok) throw new Error(getErrorMessage(result, 'Could not delete this event.'));
    await loadCalendarMonth();
    showToast('Event deleted.');
  } catch (error) {
    showToast(error instanceof Error ? error.message : 'Could not delete this event.', 'error');
  }
}

async function importCalendarFile(file) {
  if (!file) return;
  try {
    const response = await fetch('/api/calendar/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ics: await file.text() }),
    });
    const result = await response.json().catch(() => null);
    if (!response.ok) throw new Error(getErrorMessage(result, 'Could not import this .ics file.'));
    await loadCalendarMonth();
    showToast(`Imported ${result.imported} event${result.imported === 1 ? '' : 's'}.`);
  } catch (error) {
    showToast(error instanceof Error ? error.message : 'Could not import this .ics file.', 'error');
  } finally {
    document.getElementById('ics-file').value = '';
  }
}

function setSending(value) {
  sending = value;
  question.disabled = value;
  sendButton.disabled = value || !question.value.trim();
  composer.setAttribute('aria-busy', String(value));
}

function scrollMessages(force = false) {
  const nearBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 200;
  if (force || nearBottom) {
    document.getElementById('composer').scrollIntoView({ block: 'end' });
  }
}

const INLINE_MARKDOWN_PATTERN = /(`+)([^`]+?)\1|(\*\*|__)(?=\S)([\s\S]*?\S)\3|(?<![\w*_])([*_])(?=\S)([^*_\n]*?\S)\5(?![\w])|(\[[^\]\n]+\]\((?:https?:\/\/|mailto:)[^\s)]+\))/g;

function appendInlineMarkdown(parent, text) {
  let lastIndex = 0;
  for (const match of text.matchAll(INLINE_MARKDOWN_PATTERN)) {
    if (match.index > lastIndex) {
      parent.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
    }
    const [token, , codeText, boldMarker, boldText, italicMarker, italicText, linkToken] = match;
    if (codeText !== undefined) {
      const code = document.createElement('code');
      code.textContent = codeText;
      parent.appendChild(code);
    } else if (boldMarker) {
      const strong = document.createElement('strong');
      appendInlineMarkdown(strong, boldText);
      parent.appendChild(strong);
    } else if (italicMarker) {
      const em = document.createElement('em');
      appendInlineMarkdown(em, italicText);
      parent.appendChild(em);
    } else if (linkToken) {
      const linkMatch = linkToken.match(/^\[([^\]]+)\]\((.+)\)$/);
      const link = document.createElement('a');
      link.href = linkMatch[2];
      link.textContent = linkMatch[1];
      if (/^https?:/i.test(linkMatch[2])) {
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
      }
      parent.appendChild(link);
    }
    lastIndex = match.index + token.length;
  }
  if (lastIndex < text.length) {
    parent.appendChild(document.createTextNode(text.slice(lastIndex)));
  }
}

function renderMarkdown(container, text) {
  container.replaceChildren();
  const lines = String(text ?? '').replace(/\r\n/g, '\n').split('\n');
  const blockStart = /^\s*(?:[-*+]\s+|\d+[.)]\s+|#{1,4}\s+|>\s?)/;
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) {
      index += 1;
      continue;
    }

    const bulletMatch = line.match(/^\s*[-*+]\s+(.*)$/);
    const orderedMatch = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (bulletMatch || orderedMatch) {
      const list = document.createElement(bulletMatch ? 'ul' : 'ol');
      const itemPattern = bulletMatch ? /^\s*[-*+]\s+(.*)$/ : /^\s*\d+[.)]\s+(.*)$/;
      while (index < lines.length) {
        const itemMatch = lines[index].match(itemPattern);
        if (!itemMatch) break;
        const item = document.createElement('li');
        const taskMatch = itemMatch[1].match(/^\[([ xX])\]\s+(.*)$/);
        if (taskMatch) {
          const checked = taskMatch[1].toLowerCase() === 'x';
          item.className = checked ? 'task-item is-done' : 'task-item';
          const checkbox = document.createElement('input');
          checkbox.type = 'checkbox';
          checkbox.checked = checked;
          checkbox.disabled = true;
          checkbox.tabIndex = -1;
          checkbox.setAttribute('aria-hidden', 'true');
          item.appendChild(checkbox);
          appendInlineMarkdown(item, taskMatch[2]);
        } else {
          appendInlineMarkdown(item, itemMatch[1]);
        }
        list.appendChild(item);
        index += 1;
      }
      container.appendChild(list);
      continue;
    }

    const headingMatch = line.match(/^\s*#{1,4}\s+(.*)$/);
    if (headingMatch) {
      const heading = document.createElement('p');
      heading.className = 'md-heading';
      appendInlineMarkdown(heading, headingMatch[1]);
      container.appendChild(heading);
      index += 1;
      continue;
    }

    const quoteMatch = line.match(/^\s*>\s?(.*)$/);
    if (quoteMatch) {
      const quote = document.createElement('blockquote');
      appendInlineMarkdown(quote, quoteMatch[1]);
      container.appendChild(quote);
      index += 1;
      continue;
    }

    const paragraph = document.createElement('p');
    appendInlineMarkdown(paragraph, line.trim());
    index += 1;
    while (index < lines.length && lines[index].trim() && !blockStart.test(lines[index])) {
      paragraph.appendChild(document.createElement('br'));
      appendInlineMarkdown(paragraph, lines[index].trim());
      index += 1;
    }
    container.appendChild(paragraph);
  }
}

function addMessage(text, role, steps) {
  const row = document.createElement('article');
  row.className = `message-row ${role === 'user' ? 'is-user' : ''}`;

  const avatar = document.createElement('span');
  avatar.className = 'message-avatar';
  avatar.setAttribute('aria-hidden', 'true');
  if (role === 'user') avatar.textContent = 'YOU';
  else avatar.appendChild(icon('sparkles'));

  const body = document.createElement('div');
  body.className = 'message-body';
  const author = document.createElement('span');
  author.className = 'message-author';
  author.textContent = role === 'user' ? 'You' : role === 'tool' ? 'Actions' : 'TaskPilot';

  const bubble = document.createElement('div');
  bubble.className = 'message-bubble';
  const content = document.createElement('div');
  content.className = 'message-text';
  if (role === 'assistant') renderMarkdown(content, text);
  else content.textContent = text;
  bubble.appendChild(content);
  body.append(author, bubble);
  row.append(avatar, body);

  if (steps?.length) {
    const tools = document.createElement('div');
    tools.className = 'tool-steps';
    for (const step of steps) tools.appendChild(createToolStep(step));
    bubble.appendChild(tools);
  }

  messages.appendChild(row);
  scrollMessages();
  return { row, bubble, content, body, rawText: role === 'assistant' ? String(text ?? '') : '' };
}

function createToolStep(step) {
  const details = document.createElement('details');
  details.className = 'tool-step';
  const summary = document.createElement('summary');
  summary.append(
    icon('sparkles'),
    document.createTextNode(step.tool || 'Tool action'),
  );
  const args = document.createElement('code');
  args.textContent = JSON.stringify(step.args ?? {}, null, 2);
  details.append(summary, args);
  return details;
}

function createWelcome() {
  const welcome = document.createElement('div');
  welcome.className = 'welcome-state';

  const mark = document.createElement('span');
  mark.className = 'welcome-mark';
  mark.appendChild(icon('sparkles'));

  const title = document.createElement('h2');
  title.textContent = 'What would you like to get done?';
  const description = document.createElement('p');
  description.textContent =
    'Ask for a plan, manage your tasks, check the weather, or make sense of your schedule.';

  const suggestions = document.createElement('div');
  suggestions.className = 'suggestions';
  const prompts = [
    ['Plan my day', 'Plan my day with my tasks, calendar and weather'],
    ['Add a task', 'Add a task for tomorrow'],
    ['Check my list', "What's on my list?"],
    ['Weather in Dhaka', "What's the weather in Dhaka today?"],
  ];

  for (const [label, prompt] of prompts) {
    const button = document.createElement('button');
    button.className = 'suggestion';
    button.type = 'button';
    button.append(icon('sparkles'), document.createTextNode(label));
    button.addEventListener('click', () => {
      question.value = prompt;
      resizeInput();
      sendButton.disabled = !prompt;
      question.focus();
    });
    suggestions.appendChild(button);
  }

  welcome.append(mark, title, description, suggestions);
  messages.replaceChildren(welcome);
}

function setPlanLoading() {
  planCard.className = 'plan-card is-loading';
  planCard.setAttribute('aria-busy', 'true');
  const loading = document.createElement('div');
  loading.className = 'plan-loading';
  const mark = document.createElement('span');
  mark.className = 'plan-icon';
  mark.appendChild(icon('sparkles'));
  const copy = document.createElement('span');
  copy.className = 'plan-copy';
  const title = document.createElement('strong');
  title.textContent = 'Getting your day ready';
  const subtitle = document.createElement('span');
  subtitle.textContent = 'Putting together your daily briefing…';
  copy.append(title, subtitle);
  const spinner = document.createElement('span');
  spinner.className = 'spinner';
  spinner.setAttribute('aria-hidden', 'true');
  loading.append(mark, copy, spinner);
  planCard.replaceChildren(loading);
}

function renderPlan(plan) {
  planCard.className = 'plan-card';
  planCard.setAttribute('aria-busy', 'false');

  const content = document.createElement('div');
  content.className = 'plan-content';
  const mark = document.createElement('span');
  mark.className = 'plan-icon';
  mark.appendChild(icon('sun'));

  const copy = document.createElement('div');
  copy.className = 'plan-copy';
  const titleRow = document.createElement('div');
  titleRow.className = 'plan-title-row';
  const title = document.createElement('strong');
  title.textContent = 'Your daily briefing';
  const date = document.createElement('span');
  date.className = 'plan-date';
  date.textContent = plan.date || '';
  titleRow.append(title, date);
  const body = document.createElement('p');
  body.className = 'plan-body';
  renderMarkdown(body, plan.content);
  copy.append(titleRow, body);

  const refresh = document.createElement('button');
  refresh.className = 'icon-button plan-refresh';
  refresh.type = 'button';
  refresh.setAttribute('aria-label', 'Refresh daily briefing');
  refresh.title = 'Refresh briefing';
  refresh.appendChild(icon('refresh'));
  refresh.addEventListener('click', () => loadPlan(true));
  content.append(mark, copy, refresh);
  planCard.replaceChildren(content);
}

function renderPlanError(message) {
  planCard.className = 'plan-card is-error';
  planCard.setAttribute('aria-busy', 'false');

  const content = document.createElement('div');
  content.className = 'plan-content';
  const mark = document.createElement('span');
  mark.className = 'plan-icon';
  mark.appendChild(icon('refresh'));

  const copy = document.createElement('div');
  copy.className = 'plan-copy';
  const title = document.createElement('strong');
  title.textContent = 'Your briefing is taking a break';
  const body = document.createElement('p');
  body.className = 'plan-body';
  body.textContent = message;
  copy.append(title, body);

  const retry = document.createElement('button');
  retry.className = 'plan-retry';
  retry.type = 'button';
  retry.textContent = 'Try again';
  retry.addEventListener('click', () => loadPlan(true));
  content.append(mark, copy, retry);
  planCard.replaceChildren(content);
}

function getErrorMessage(body, fallback) {
  if (typeof body?.message === 'string') return body.message;
  if (Array.isArray(body?.message)) return body.message.join(', ');
  if (typeof body?.error === 'string') return body.error;
  return fallback;
}

async function loadPlan(refresh = false) {
  setPlanLoading();
  try {
    const response = await fetch(`/api/agent/daily-plan${refresh ? '/refresh' : ''}`, {
      method: refresh ? 'POST' : 'GET',
    });
    const plan = await response.json().catch(() => null);
    if (!response.ok) {
      throw new Error(getErrorMessage(plan, 'The daily briefing could not be loaded.'));
    }
    if (!plan || typeof plan.content !== 'string') {
      throw new Error('The server returned an invalid daily briefing.');
    }
    renderPlan(plan);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'The daily briefing could not be loaded.';
    renderPlanError(message);
  }
}

function conversationGroup(dateValue) {
  const date = new Date(dateValue);
  if (Number.isNaN(date.getTime())) return 'Earlier';
  const today = new Date();
  const dateKey = (value) => `${value.getFullYear()}-${value.getMonth()}-${value.getDate()}`;
  if (dateKey(date) === dateKey(today)) return 'Today';
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  if (dateKey(date) === dateKey(yesterday)) return 'Yesterday';
  return 'Earlier';
}

let convosRequestId = 0;

async function loadConvos() {
  const requestId = ++convosRequestId;
  try {
    const response = await fetch('/api/agent/conversations');
    if (!response.ok) throw new Error('Unable to load recent chats.');
    const convos = await response.json();
    if (!Array.isArray(convos)) throw new Error('Unexpected conversation response.');
    if (requestId !== convosRequestId) return;

    document.getElementById('recent-count').textContent = convos.length ? String(convos.length) : '';
    const fragment = document.createDocumentFragment();
    if (!convos.length) {
      const empty = document.createElement('p');
      empty.className = 'conversation-empty';
      empty.textContent = 'Your conversations will show up here.';
      fragment.appendChild(empty);
      convoList.replaceChildren(fragment);
      return;
    }

    let activeGroup = '';
    for (const convo of convos) {
      const group = conversationGroup(convo.createdAt);
      if (group !== activeGroup) {
        const label = document.createElement('p');
        label.className = 'conversation-group';
        label.textContent = group;
        fragment.appendChild(label);
        activeGroup = group;
      }

      const button = document.createElement('button');
      button.className = `conversation-button${convo.id === conversationId ? ' active' : ''}`;
      button.type = 'button';
      button.setAttribute('role', 'listitem');
      button.title = convo.title || 'Untitled conversation';
      const conversationIcon = icon('message', 'icon conversation-icon');
      const title = document.createElement('span');
      title.className = 'conversation-title';
      title.textContent = convo.title || 'Untitled conversation';
      button.append(conversationIcon, title);
      button.addEventListener('click', () => loadConvo(convo.id));
      fragment.appendChild(button);
    }
    convoList.replaceChildren(fragment);
  } catch {
    if (requestId !== convosRequestId) return;
    document.getElementById('recent-count').textContent = '';
    const error = document.createElement('p');
    error.className = 'conversation-empty';
    error.textContent = 'Could not load recent chats.';
    convoList.replaceChildren(error);
  }
}

async function loadConvo(id) {
  openAssistantView();
  try {
    const response = await fetch(`/api/agent/conversations/${encodeURIComponent(id)}`);
    const convo = await response.json().catch(() => null);
    if (!response.ok) throw new Error(getErrorMessage(convo, 'Could not open this conversation.'));
    renderConversation(convo);
    closeSidebar();
  } catch (error) {
    showToast(error instanceof Error ? error.message : 'Could not open this conversation.', 'error');
  }
}

function renderConversation(convo) {
  conversationId = convo.id;
  messages.replaceChildren();
  let lastAssistant = null;
  let toolSteps = null;
  for (const message of convo.messages || []) {
    if (message.role === 'user') {
      addMessage(message.content, 'user');
      lastAssistant = null;
      toolSteps = null;
    } else if (message.role === 'assistant') {
      lastAssistant = addMessage(message.content, 'assistant');
      toolSteps = null;
    } else if (message.role === 'tool') {
      try {
        const step = JSON.parse(message.content);
        if (lastAssistant) {
          if (!toolSteps) {
            toolSteps = document.createElement('div');
            toolSteps.className = 'tool-steps';
            lastAssistant.bubble.appendChild(toolSteps);
          }
          toolSteps.appendChild(createToolStep(step));
        } else {
          addMessage('', 'tool', [step]);
        }
      } catch {
        addMessage('An action was recorded but could not be displayed.', 'assistant');
        lastAssistant = null;
        toolSteps = null;
      }
    }
  }
  if (!messages.childElementCount) createWelcome();
  loadConvos();
  scrollMessages(true);
}

function newChat() {
  if (!isAuthenticated || sending) return;
  openAssistantView();
  conversationId = null;
  createWelcome();
  setAssistantState('Ready for a request');
  loadConvos();
  closeSidebar();
  document.querySelector('.chat-card').scrollIntoView({ block: 'start', behavior: 'smooth' });
  question.focus({ preventScroll: true });
}

function setSidebarOpen(open) {
  sidebar.classList.toggle('open', open);
  mobileScrim.classList.toggle('visible', open);
  document.getElementById('menu-toggle').setAttribute('aria-expanded', String(open));
  document.body.classList.toggle('nav-open', open);
}

function closeSidebar() {
  setSidebarOpen(false);
}

function resizeInput() {
  question.style.height = 'auto';
  question.style.height = `${Math.min(question.scrollHeight, 150)}px`;
  sendButton.disabled = sending || !question.value.trim();
}

async function responseError(response) {
  const body = await response.json().catch(() => null);
  return getErrorMessage(body, `Request failed (${response.status}).`);
}

function removeTypingIndicator(element) {
  element.querySelector('.typing-indicator')?.remove();
}

function showTypingIndicator(element) {
  const typing = document.createElement('span');
  typing.className = 'typing-indicator';
  typing.setAttribute('aria-label', 'Thinking');
  for (let i = 0; i < 3; i++) typing.appendChild(document.createElement('span'));
  element.appendChild(typing);
}

function handleStreamEvent(event, message, toolSteps) {
  if (event.type === 'delta') {
    removeTypingIndicator(message.content);
    message.rawText += event.text;
    renderMarkdown(message.content, message.rawText);
    setAssistantState('Writing a reply', 'busy');
  } else if (event.type === 'step') {
    removeTypingIndicator(message.content);
    toolSteps.appendChild(createToolStep(event.step));
    if (!toolSteps.isConnected) message.bubble.appendChild(toolSteps);
    setAssistantState(`Working with ${event.step.tool}`, 'busy');
  } else if (event.type === 'done') {
    if (message.rawText) renderMarkdown(message.content, message.rawText);
    conversationId = event.conversationId;
    void loadConvos();
  } else if (event.type === 'error') {
    removeTypingIndicator(message.content);
    message.bubble.classList.add('is-error');
    message.content.textContent = event.message || 'The assistant could not complete this request.';
    setAssistantState('Something went wrong', 'error');
    showToast(message.content.textContent, 'error');
    void loadConvos();
  }
  scrollMessages();
}

function parseSseEvent(raw, message, toolSteps) {
  const data = raw
    .split(/\r?\n/)
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice(5).trimStart())
    .join('\n');
  if (!data) return;
  try {
    handleStreamEvent(JSON.parse(data), message, toolSteps);
  } catch {
    message.bubble.classList.add('is-error');
    message.content.textContent = 'The assistant returned a response that could not be read.';
    setAssistantState('Something went wrong', 'error');
  }
}

async function ask(event) {
  event?.preventDefault();
  if (!isAuthenticated) return;
  const prompt = question.value.trim();
  if (!prompt || sending) return;

  messages.querySelector('.welcome-state')?.remove();
  addMessage(prompt, 'user');
  scrollMessages(true);
  question.value = '';
  resizeInput();
  setSending(true);
  setAssistantState('Thinking through your request…', 'busy');

  const message = addMessage('', 'assistant');
  showTypingIndicator(message.content);
  const toolSteps = document.createElement('div');
  toolSteps.className = 'tool-steps';

  try {
    const response = await fetch('/api/agent/chat/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: prompt,
        conversationId,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      }),
    });
    if (!response.ok) throw new Error(await responseError(response));
    if (!response.body) throw new Error('Streaming is unavailable in this browser.');

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const parts = buffer.split(/\r?\n\r?\n/);
      buffer = parts.pop() || '';
      for (const part of parts) parseSseEvent(part, message, toolSteps);
      if (done) {
        if (buffer.trim()) parseSseEvent(buffer, message, toolSteps);
        break;
      }
    }

    removeTypingIndicator(message.content);
    if (!message.content.textContent && !toolSteps.childElementCount) {
      message.bubble.classList.add('is-error');
      message.content.textContent = 'The assistant returned an empty response. Please try again.';
      setAssistantState('No response received', 'error');
    } else if (!assistantState.classList.contains('is-error')) {
      setAssistantState('Ready for a request');
    }
  } catch (error) {
    removeTypingIndicator(message.content);
    message.bubble.classList.add('is-error');
    message.content.textContent = error instanceof Error
      ? error.message
      : 'Could not reach the assistant. Check your connection and try again.';
    setAssistantState('Something went wrong', 'error');
    showToast(message.content.textContent, 'error');
  } finally {
    setSending(false);
    resizeInput();
    scrollMessages();
  }
}

function setDates() {
  const now = new Date();
  const shortDate = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  const longDate = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  document.getElementById('today-label').textContent = shortDate.format(now);
  document.getElementById('long-date').textContent = longDate.format(now);
}

document.getElementById('new-chat').addEventListener('click', newChat);
document.getElementById('clear-chat').addEventListener('click', newChat);
document.getElementById('menu-toggle').addEventListener('click', () => setSidebarOpen(true));
document.getElementById('sidebar-close').addEventListener('click', closeSidebar);
mobileScrim.addEventListener('click', closeSidebar);
composer.addEventListener('submit', ask);
question.addEventListener('input', resizeInput);
question.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey) ask(event);
});
document.getElementById('calendar-connect-link').addEventListener('click', openCalendarView);
document.getElementById('calendar-button').addEventListener('click', openCalendarView);
document.querySelector('.primary-nav a[href="/"]').addEventListener('click', (event) => {
  event.preventDefault();
  openAssistantView();
  closeSidebar();
});
document.getElementById('add-event-button').addEventListener('click', () => openEventForm());
document.getElementById('import-ics-button').addEventListener('click', () => {
  document.getElementById('ics-file').click();
});
document.getElementById('ics-file').addEventListener('change', (event) => {
  void importCalendarFile(event.currentTarget.files?.[0]);
});
document.getElementById('calendar-prev').addEventListener('click', () => {
  moveCalendar(-1);
});
document.getElementById('calendar-next').addEventListener('click', () => {
  moveCalendar(1);
});
document.querySelectorAll('[data-calendar-view]').forEach((button) => {
  button.addEventListener('click', () => {
    calendarView = button.dataset.calendarView;
    if (calendarView === 'day') selectedCalendarDate = localDateKey(new Date());
    const selected = dateFromKey(selectedCalendarDate);
    calendarMonth = new Date(selected.getFullYear(), selected.getMonth(), 1);
    void loadCalendarMonth();
  });
});
document.getElementById('event-dialog').addEventListener('cancel', (event) => {
  event.preventDefault();
  closeEventForm();
});
document.getElementById('event-dialog').addEventListener('click', (event) => {
  if (event.target === event.currentTarget) closeEventForm();
});
document.getElementById('event-form').addEventListener('submit', saveCalendarEvent);
document.getElementById('event-save-another').addEventListener('click', () => {
  void saveCalendarEvent(null, true);
});
document.getElementById('event-cancel').addEventListener('click', closeEventForm);
document.getElementById('event-form-close').addEventListener('click', closeEventForm);
document.getElementById('event-all-day').addEventListener('change', (event) => {
  const start = document.getElementById('event-start');
  const end = document.getElementById('event-end');
  const startValue = start.value;
  const endValue = end.value;
  setEventFormDateTypes(event.currentTarget.checked);
  start.value = event.currentTarget.checked ? startValue.slice(0, 10) : `${startValue.slice(0, 10)}T09:00`;
  end.value = event.currentTarget.checked ? endValue.slice(0, 10) : `${endValue.slice(0, 10)}T10:00`;
});
document.getElementById('demo-login-button').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const response = await fetch('/api/auth/demo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: document.getElementById('demo-email').textContent,
        password: document.getElementById('demo-password').textContent,
      }),
    });
    if (!response.ok) throw new Error(await responseError(response));
    window.location.reload();
  } catch (error) {
    showToast(error instanceof Error ? error.message : 'Demo sign-in failed.', 'error');
    button.disabled = false;
  }
});

function moveCalendar(direction) {
  const selected = dateFromKey(selectedCalendarDate);
  if (calendarView === 'month') {
    const targetMonth = new Date(selected.getFullYear(), selected.getMonth() + direction, 1);
    const targetDay = Math.min(selected.getDate(), new Date(
      targetMonth.getFullYear(),
      targetMonth.getMonth() + 1,
      0,
    ).getDate());
    targetMonth.setDate(targetDay);
    selectedCalendarDate = localDateKey(targetMonth);
  } else {
    selected.setDate(selected.getDate() + direction * (calendarView === 'week' ? 7 : 1));
    selectedCalendarDate = localDateKey(selected);
  }
  const updated = dateFromKey(selectedCalendarDate);
  calendarMonth = new Date(updated.getFullYear(), updated.getMonth(), 1);
  void loadCalendarMonth();
}
document.getElementById('profile-signout').addEventListener('click', async () => {
  const signout = document.getElementById('profile-signout');
  signout.disabled = true;
  try {
    const response = await fetch('/api/auth/google/logout', { method: 'POST' });
    if (!response.ok) throw new Error('Could not sign out. Please try again.');
    conversationId = null;
    messages.replaceChildren();
    await loadAuthStatus();
    openAssistantView();
    showToast('You have signed out.');
  } catch (error) {
    showToast(error instanceof Error ? error.message : 'Could not sign out.', 'error');
  } finally {
    signout.disabled = false;
  }
});

document.addEventListener('keydown', (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    newChat();
  }
  if (event.key === 'Escape') closeSidebar();
});

const calendarStatus = new URLSearchParams(location.search).get('calendar');
const calendarStatusMessages = {
  connected: ['Google Calendar connected. Ask TaskPilot about your schedule.', 'info'],
  cancelled: ['Google Calendar connection was cancelled.', 'error'],
  invalid: ['The Google sign-in request expired. Please try again.', 'error'],
  account_mismatch: ['Choose the same Google account you used to sign in before connecting Calendar.', 'error'],
  error: ['Google Calendar could not be connected. Check the server configuration and logs.', 'error'],
};
const authStatus = new URLSearchParams(location.search).get('auth');
const authStatusMessages = {
  connected: ['You are signed in with Google.', 'info'],
  cancelled: ['Google sign-in was cancelled.', 'error'],
  invalid: ['The Google sign-in request expired. Please try again.', 'error'],
  error: ['Google sign-in failed. Check the server configuration and logs.', 'error'],
};
if (calendarStatusMessages[calendarStatus]) {
  const [message, type] = calendarStatusMessages[calendarStatus];
  showToast(message, type);
}
if (authStatusMessages[authStatus]) {
  const [message, type] = authStatusMessages[authStatus];
  showToast(message, type);
}
if (calendarStatusMessages[calendarStatus] || authStatusMessages[authStatus]) {
  history.replaceState(null, '', '/');
}

setDates();
loadAuthStatus().then((signedIn) => {
  if (!signedIn) return;
  createWelcome();
  loadConvos();
  loadPlan();
});

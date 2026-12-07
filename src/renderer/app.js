'use strict';

/* ==================================================================
   SkimPeek — renderer
   Talks to the main process only through window.todo (preload).
   ================================================================== */

const api = window.todo;

// --- App data (mirrors main's state) ---
let tasks = [];
let settings = { theme: 'light', alwaysOnTop: false, startAtLogin: false };

// --- View state (renderer-only) ---
let currentTab = 'active';     // active | done
let currentFilter = 'all';     // all | week | urgent (urgent set via the strip)
let currentSource = 'all';     // all | personal | clickup | classroom
let quickWhen = 'today';       // quick-add deadline chip: today | tomorrow | custom
let focusId = null;            // task being focused, or null
let focusMode = 'view';        // 'view' (read) | 'edit'
let showSettings = false;      // settings view open?
let showGithub = false;        // github panel open?
let showAbout = false;         // about/credits view open?
let githubData = null;         // last GitHub fetch result
let workId = null;             // task being focused on (focus session)
let workStart = 0;             // focus session start time (ms)
let workTimer = null;          // interval handle for the live timer
let compact = false;           // compact summary view (chrome stripped)
let prevTab = null;            // tab/filter to restore when leaving compact
let prevFilter = null;
let addOpen = false;           // quick-add input expanded? (collapsed = dim "+")

let lastAction = null;         // for undo: { type, task }
let toastTimer = null;
let dragId = null;

/* ------------------------------------------------------------------ */
/* Element refs                                                         */
/* ------------------------------------------------------------------ */
const el = (id) => document.getElementById(id);
const strip = el('strip');
const taskList = el('taskList');
const emptyMsg = el('emptyMsg');
const listView = el('listView');
const focusView = el('focusView');
const focusBody = el('focusBody');
const focusFooter = el('focusFooter');
const settingsView = el('settingsView');
const githubView = el('githubView');
const githubBody = el('githubBody');
const aboutView = el('aboutView');
const quickAdd = el('quickAdd');
const qaChips = el('qaChips');
const stripText = el('stripText');
const toast = el('toast');
const toastMsg = el('toastMsg');

/* ------------------------------------------------------------------ */
/* Date helpers                                                         */
/* ------------------------------------------------------------------ */
function effectiveDeadline(task) {
  if (!task.deadline) return null;
  const time = task.deadlineTime ? task.deadlineTime : '23:59:59';
  const d = new Date(task.deadline + 'T' + time);
  return isNaN(d.getTime()) ? null : d;
}

function dateStr(d) {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

function todayStr() {
  return dateStr(new Date());
}

function tomorrowStr() {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return dateStr(d);
}

function startOfToday() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

// Monday-based week range, shifted by `offset` weeks.
function weekRange(offset) {
  const now = new Date();
  const day = (now.getDay() + 6) % 7; // 0 = Monday
  const start = new Date(now);
  start.setDate(now.getDate() - day + offset * 7);
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setDate(start.getDate() + 6);
  end.setHours(23, 59, 59, 999);
  return { start, end };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
                'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function shortDate(d) {
  return `${MONTHS[d.getMonth()]} ${d.getDate()}`;
}

function fullDate(d) {
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
}

// "15:30" -> "3:30 PM"
function to12h(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  const period = h >= 12 ? 'PM' : 'AM';
  const hour = h % 12 || 12;
  return `${hour}:${String(m).padStart(2, '0')} ${period}`;
}

// New deadline after pushing a task back by n hours or n days.
// Counts from the deadline, or from now if the task is already overdue,
// so a push never lands in the past. Days keep the task's time of day.
function pushedDeadline(task, n, unit) {
  const now = new Date();
  if (unit === 'hour') {
    const due = effectiveDeadline(task);
    const from = due && due > now ? due : now;
    const d = new Date(from.getTime() + n * 3600000);
    const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    return { deadline: dateStr(d), deadlineTime: hhmm };
  }
  const day = task.deadline && task.deadline > todayStr()
    ? new Date(task.deadline + 'T00:00:00')
    : startOfDay(now);
  day.setDate(day.getDate() + n);
  return { deadline: dateStr(day), deadlineTime: task.deadlineTime || null };
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function startOfDay(d) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

// A readable, relative day label: Today / Tomorrow / Yesterday / weekday / date.
function relativeDayLabel(due, now) {
  const diffDays = Math.round((startOfDay(due) - startOfDay(now)) / 86400000);
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Tomorrow';
  if (diffDays === -1) return 'Yesterday';
  if (diffDays > 1 && diffDays < 7) return WEEKDAYS[due.getDay()];
  const sameYear = due.getFullYear() === now.getFullYear();
  return sameYear ? shortDate(due) : fullDate(due);
}

// "Today, 3:59 PM" / "Tomorrow" / "Oct 12, 2027"
function relativeDeadline(task) {
  const due = effectiveDeadline(task);
  if (!due) return 'No deadline';
  const dayLabel = relativeDayLabel(due, new Date());
  return task.deadlineTime ? `${dayLabel}, ${to12h(task.deadlineTime)}` : dayLabel;
}

// Compact deadline for list rows: { text, cls } where cls is '', 'today' or 'overdue'.
// Rows always sit under an Overdue / Today / ... header, so the text never repeats it:
// an overdue row says only how late ("20h"), a today row only its time ("5:00 PM").
function listDeadline(task) {
  const due = effectiveDeadline(task);
  if (!due) return { text: 'No deadline', cls: '' };
  const now = new Date();
  const diff = due.getTime() - now.getTime();

  if (diff < 0) {
    const mins = Math.floor(-diff / 60000);
    let text;
    if (mins < 60) text = `${Math.max(1, mins)}m`;
    else if (mins < 1440) text = `${Math.floor(mins / 60)}h`;
    else text = `${Math.floor(mins / 1440)}d`;
    return { text, cls: 'overdue' };
  }

  const diffDays = Math.round((startOfDay(due) - startOfDay(now)) / 86400000);
  const time = task.deadlineTime ? ' ' + to12h(task.deadlineTime) : '';
  if (diffDays === 0) return { text: time.trim(), cls: 'today' };
  if (diffDays === 1) return { text: 'Tomorrow' + time, cls: '' };
  if (diffDays >= 2 && diffDays <= 6) return { text: `in ${diffDays} days`, cls: '' };
  const sameYear = due.getFullYear() === now.getFullYear();
  return { text: sameYear ? shortDate(due) : fullDate(due), cls: '' };
}

// Short relative phrase for the focus deadline line: "in 15 days", "today",
// "tomorrow", "2 days overdue". Empty when there's nothing useful to add.
function relPhrase(task) {
  const due = effectiveDeadline(task);
  if (!due) return '';
  const diff = due.getTime() - Date.now();
  if (diff < 0) {
    const mins = Math.floor(-diff / 60000);
    if (mins < 60) return `${Math.max(1, mins)} min overdue`;
    if (mins < 1440) return `${Math.floor(mins / 60)}h overdue`;
    const days = Math.floor(mins / 1440);
    return `${days} day${days > 1 ? 's' : ''} overdue`;
  }
  const diffDays = Math.round((startOfDay(due) - startOfDay(new Date())) / 86400000);
  if (diffDays === 0) return 'today';
  if (diffDays === 1) return 'tomorrow';
  if (diffDays >= 2) return `in ${diffDays} days`;
  return '';
}

// Which section a task belongs to in the grouped list.
function sectionOf(task) {
  if (task.done) return 'Done';
  const u = urgency(task);
  if (u === 'overdue') return 'Overdue';
  if (u === 'today') return 'Today';
  const due = effectiveDeadline(task);
  if (due && due <= weekRange(0).end) return 'This week';
  return 'Later';
}

const SECTION_ORDER = ['Overdue', 'Today', 'This week', 'Later', 'Done'];

// Classify an open task's urgency for accents/sorting.
function urgency(task) {
  const due = effectiveDeadline(task);
  if (!due) return 'future';
  const now = new Date();
  if (due.getTime() < now.getTime()) return 'overdue';
  const todayStart = startOfToday();
  const todayEnd = new Date(todayStart);
  todayEnd.setHours(23, 59, 59, 999);
  if (due.getTime() <= todayEnd.getTime()) return 'today';
  return 'future';
}

function formatCompleted(task) {
  if (!task.completedAt) return '';
  const d = new Date(task.completedAt);
  return `Done ${shortDate(d)}`;
}

/* ------------------------------------------------------------------ */
/* Filtering + sorting                                                  */
/* ------------------------------------------------------------------ */
function passesTab(task) {
  return currentTab === 'done' ? task.done : !task.done;
}

function passesFilter(task) {
  if (currentFilter === 'all') return true;
  if (currentFilter === 'urgent') {
    return !task.done && (urgency(task) === 'overdue' || urgency(task) === 'today');
  }
  const due = effectiveDeadline(task);
  if (!due) return false;
  if (currentFilter === 'today') {
    return startOfDay(due).getTime() === startOfToday().getTime();
  }
  const range = weekRange(0);
  return due >= range.start && due <= range.end;
}

function sortTasks(list) {
  return list.slice().sort((a, b) => {
    if (currentTab === 'done' || (a.done && b.done)) {
      // Done tasks: most recently completed first.
      return new Date(b.completedAt || 0) - new Date(a.completedAt || 0);
    }
    // Open tasks: overdue first, then nearest deadline (ascending time).
    const da = effectiveDeadline(a);
    const db = effectiveDeadline(b);
    const ta = da ? da.getTime() : Infinity;
    const tb = db ? db.getTime() : Infinity;
    if (ta !== tb) return ta - tb;
    // Same deadline moment: honour manual drag order, then creation time.
    const oa = a.order ?? Infinity;
    const ob = b.order ?? Infinity;
    if (oa !== ob) return oa - ob;
    return new Date(a.createdAt) - new Date(b.createdAt);
  });
}

function passesSource(task) {
  if (currentSource === 'all') return true;
  if (currentSource === 'personal') return !task.source;
  return task.source === currentSource; // 'clickup' | 'classroom'
}

function visibleTasks() {
  return sortTasks(tasks.filter((t) => passesTab(t) && passesFilter(t) && passesSource(t)));
}

/* ------------------------------------------------------------------ */
/* Rendering                                                            */
/* ------------------------------------------------------------------ */
function render() {
  // Default everything hidden, then reveal the active view.
  listView.hidden = true;
  focusView.hidden = true;
  settingsView.hidden = true;
  githubView.hidden = true;
  aboutView.hidden = true;
  quickAdd.hidden = true;

  if (showAbout) {
    aboutView.hidden = false;
  } else if (showGithub) {
    githubView.hidden = false;
    renderGithub();
  } else if (showSettings) {
    settingsView.hidden = false;
    renderSettings();
  } else if (focusId && tasks.some((t) => t.id === focusId)) {
    focusView.hidden = false;
    renderFocus();
  } else {
    focusId = null;
    listView.hidden = false;
    quickAdd.hidden = false;
    renderList();
  }
  renderStrip();
  strip.hidden = showGithub; // the GitHub page is about PRs, not task deadlines
  renderChrome();

  // The focus overlay floats above whatever view is active.
  el('workOverlay').hidden = !(workId && tasks.some((t) => t.id === workId));
}

/* ------------------------------------------------------------------ */
/* Focus session (work on one task, blur the rest, live timer)         */
/* ------------------------------------------------------------------ */
function fmtElapsed(ms) {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')}`
    : `${m}:${String(ss).padStart(2, '0')}`;
}

function updateWorkTimer() {
  el('workTimer').textContent = fmtElapsed(Date.now() - workStart);
}

function startWork(id) {
  const t = tasks.find((x) => x.id === id);
  if (!t) return;
  workId = id;
  workStart = Date.now();
  el('workTitle').textContent = t.title;
  updateWorkTimer();
  clearInterval(workTimer);
  workTimer = setInterval(updateWorkTimer, 1000);
  render();
}

function stopWork() {
  workId = null;
  clearInterval(workTimer);
  workTimer = null;
  render();
}

async function finishWork() {
  const id = workId;
  stopWork();
  if (!id) return;
  const s = await api.toggleDone(id);
  if (s && !s.error) { tasks = s.tasks; settings = s.settings; }
  lastAction = { type: 'toggle', id };
  render();
  showToast('Completed');
}

// Theme can be explicit or follow the OS.
function effectiveTheme() {
  if (settings.theme === 'system') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return settings.theme;
}

function renderChrome() {
  const theme = effectiveTheme();
  document.documentElement.setAttribute('data-theme', theme);

  // ⋮ menu item states
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  el('themeState').textContent = cap(settings.theme || 'light');
  el('pinState').textContent = settings.alwaysOnTop ? '✓' : '';
  el('lockState').textContent = settings.locked ? '✓' : '';
  document.body.classList.toggle('locked', !!settings.locked);

  // Integration buttons appear only when configured
  el('syncBtn').hidden = !(settings.clickupToken || settings.classroomRefreshToken);
  el('githubBtn').hidden = !settings.githubToken;

  // Unread "For me" count, shown as text beside GitHub in the ⋮ menu
  const ghCount = (githubData && githubData.ok && githubData.notifications)
    ? githubData.notifications.length : 0;
  el('githubBadge').textContent = ghCount ? `${ghCount > 99 ? '99+' : ghCount} new` : '';

  // Compact summary view
  el('note').classList.toggle('compact', compact);
  el('compactState').textContent = compact ? '✓' : '';

  // Show a count only on the currently selected tab — the other tabs' numbers are
  // just noise. In the overdue/urgent drill-down even the Active count is dropped.
  const activeCount = tasks.filter((t) => !t.done).length;
  const doneCount = tasks.filter((t) => t.done).length;
  el('countActive').textContent =
    (currentTab === 'active' && currentFilter !== 'urgent') ? (activeCount || '') : '';
  el('countDone').textContent = currentTab === 'done' ? (doneCount || '') : '';

  // Filter pills reflect state ('urgent' highlights none)
  document.querySelectorAll('.filter').forEach((b) =>
    b.classList.toggle('is-active', b.dataset.filter === currentFilter));

  // Filter toggle shows a dot when a non-default filter/source is applied.
  el('filterToggle').classList.toggle('is-active', currentSource !== 'all');

  // Type filter — offered only when imported tasks actually exist to filter
  const hasCU = tasks.some((t) => t.source === 'clickup');
  const hasGC = tasks.some((t) => t.source === 'classroom');
  el('filterToggle').hidden = !(hasCU || hasGC);
  if (el('filterToggle').hidden) el('filterPanel').hidden = true;

  // Per-source counts within the current tab AND Today/Week filter, independent of which source is selected.
  const inScope = tasks.filter((t) => passesTab(t) && passesFilter(t));
  el('scAll').textContent = inScope.length || '';
  el('scPersonal').textContent = inScope.filter((t) => !t.source).length || '';
  el('scClickup').textContent = inScope.filter((t) => t.source === 'clickup').length || '';
  el('scClassroom').textContent = inScope.filter((t) => t.source === 'classroom').length || '';
  document.querySelector('.source[data-source="clickup"]').hidden = !hasCU;
  document.querySelector('.source[data-source="classroom"]').hidden = !hasGC;
  // If the selected source is no longer available, fall back to All.
  if ((currentSource === 'clickup' && !hasCU) || (currentSource === 'classroom' && !hasGC)) {
    currentSource = 'all';
  }
  document.querySelectorAll('.source').forEach((b) =>
    b.classList.toggle('is-active', b.dataset.source === currentSource));
}

function renderStrip() {
  const open = tasks.filter((t) => !t.done);
  let overdue = 0, today = 0;
  for (const t of open) {
    const u = urgency(t);
    if (u === 'overdue') overdue++;
    else if (u === 'today') today++;
  }

  const parts = [];
  if (overdue) parts.push(`${overdue} overdue`);
  if (today) parts.push(`${today} due today`);

  strip.classList.remove('is-overdue', 'is-today', 'is-clickable');
  if (overdue) strip.classList.add('is-overdue', 'is-clickable');
  else if (today) strip.classList.add('is-today', 'is-clickable');

  stripText.textContent = parts.length ? parts.join(' · ') : 'All clear';
}

function renderList() {
  taskList.innerHTML = '';
  const list = visibleTasks();

  if (!list.length) {
    taskList.hidden = true;
    emptyMsg.hidden = false;
    emptyMsg.textContent = emptyMessage();
    return;
  }
  taskList.hidden = false;
  emptyMsg.hidden = true;

  // Group into sections (Overdue / Today / This week / Later / Done).
  const groups = {};
  for (const t of list) (groups[sectionOf(t)] ||= []).push(t);

  for (const section of SECTION_ORDER) {
    const items = groups[section];
    if (!items || !items.length) continue;
    const head = document.createElement('div');
    head.className = 'section-head';
    head.textContent = section;
    taskList.appendChild(head);
    for (const task of items) taskList.appendChild(buildTaskRow(task));
  }
}

function emptyMessage() {
  if (currentFilter === 'urgent') return 'Nothing urgent right now.';
  if (currentFilter === 'today') return 'Nothing due today.';
  if (currentFilter === 'week') return 'Nothing due this week.';
  if (currentTab === 'done') return 'No completed tasks yet.';
  if (currentTab === 'active') return 'Nothing due — add a task below.';
  return 'No tasks yet — add one below.';
}

function buildTaskRow(task) {
  const row = document.createElement('div');
  row.className = 'task';
  row.dataset.id = task.id;

  const isImported = task.source === 'clickup' || task.source === 'classroom';
  const sourceLabel = task.source === 'classroom' ? 'Classroom' : 'ClickUp';
  const u = task.done ? 'done' : urgency(task);
  if (u === 'overdue') row.classList.add('overdue');  // red accent
  if (u === 'today') row.classList.add('today');      // amber accent
  if (task.done) row.classList.add('done');
  if (isImported) row.classList.add('imported');

  // Checkbox (works for local and imported tasks; imported "done" persists via the sync map)
  const lead = document.createElement('button');
  lead.className = 'check' + (task.done ? ' checked' : '');
  lead.setAttribute('aria-label', task.done ? 'Mark not done' : 'Mark done');
  const box = document.createElement('span');
  box.className = 'check-box';
  lead.appendChild(box);
  lead.addEventListener('click', (e) => {
    e.stopPropagation();
    onToggle(task, row);
  });

  // Main
  const main = document.createElement('div');
  main.className = 'task-main';
  const title = document.createElement('div');
  title.className = 'task-title';
  title.textContent = task.title;
  const meta = document.createElement('div');
  if (task.done) {
    meta.className = 'task-meta';
    meta.textContent = formatCompleted(task);
  } else {
    const d = listDeadline(task);
    meta.className = 'task-meta' + (d.cls ? ' ' + d.cls : '');
    meta.textContent = isImported ? [d.text, sourceLabel].filter(Boolean).join(' · ') : d.text;
  }
  // One line under the title: the date text and, if set, the status pill beside it.
  const line = document.createElement('div');
  line.className = 'task-line';
  if (meta.textContent) line.append(meta);
  if (!task.done && statusOf(task.id)) line.append(statusBadge(task.id)); // a finished task has no working status
  main.append(title);
  if (line.childNodes.length) main.append(line);

  row.append(lead, main);

  // Drag grip (local open tasks only; revealed on hover via CSS)
  if (!task.done && !isImported) {
    const grip = document.createElement('span');
    grip.className = 'grip';
    grip.textContent = '⠿';
    grip.title = 'Drag to reorder';
    row.appendChild(grip);
    enableDrag(row, grip, task);
  }

  // Whole row opens focus mode
  row.addEventListener('click', () => enterFocus(task.id));
  return row;
}

function renderFocus() {
  const task = tasks.find((t) => t.id === focusId);
  if (!task) { focusId = null; render(); return; }
  el('backBtn').textContent = '‹ Back';
  if (focusMode === 'edit') buildEditForm(task);
  else buildSummary(task);
}

// Read-only summary — three zones: info card, pinned actions, dim footer.
function buildSummary(task) {
  focusBody.innerHTML = '';
  focusFooter.innerHTML = '';
  const u = task.done ? 'done' : urgency(task);
  const isCU = task.source === 'clickup' || task.source === 'classroom';
  const sourceLabel = task.source === 'classroom' ? 'Classroom' : 'ClickUp';

  /* ---- Zone 1: info card (title → deadline → description) ---- */
  const card = document.createElement('div');
  card.className = 'fx-card';

  const h = document.createElement('h2');
  h.className = 'sum-title';
  h.textContent = task.title;

  // Deadline line: dim label + value, with the single status badge at the end.
  const dueLine = document.createElement('div');
  dueLine.className = 'fx-deadline';

  const lbl = document.createElement('span');
  lbl.className = 'fx-deadline-label';
  lbl.textContent = task.done ? 'Was due' : 'Due';

  const due = effectiveDeadline(task);
  let dateText = 'No deadline';
  if (due) {
    const now = new Date();
    const datePart = due.getFullYear() === now.getFullYear() ? shortDate(due) : fullDate(due);
    const timePart = task.deadlineTime ? ' ' + to12h(task.deadlineTime) : '';
    dateText = datePart + timePart;
    if (!task.done) { const rp = relPhrase(task); if (rp) dateText += ' · ' + rp; }
  }
  const val = document.createElement('span');
  val.className = 'fx-deadline-val' + (!task.done && (u === 'overdue' || u === 'today') ? ' ' + u : '');
  val.textContent = dateText;

  const chip = document.createElement('span');
  chip.className = 'focus-chip ' + u;
  chip.textContent = task.done ? 'Done'
    : u === 'overdue' ? 'Overdue'
    : u === 'today' ? 'Due today'
    : 'Upcoming';

  dueLine.append(lbl, val);
  const chips = document.createElement('div');
  chips.className = 'fx-chips';
  chips.append(chip);
  if (!task.done) chips.append(statusBadge(task.id));
  card.append(chips, h, dueLine); // badges above the title

  // Quick push: move the deadline back without opening the edit form.
  if (!isCU && !task.done) {
    const push = document.createElement('div');
    push.className = 'fx-push';
    const steps = [[1, 'hour', '+1 hour'], [1, 'day', '+1 day'], [7, 'day', '+1 week']];
    for (const [n, unit, label] of steps) {
      if (unit === 'hour' && !task.deadlineTime) continue; // date-only tasks have no hour to move
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip';
      b.textContent = label;
      b.addEventListener('click', () => onPushDeadline(task, n, unit));
      push.append(b);
    }
    card.append(push);
  }

  // Description. Imported tasks are read-only, so no clickable placeholder.
  const hasDesc = task.description && task.description.trim();
  if (hasDesc) {
    const desc = document.createElement('p');
    desc.className = 'fx-desc';
    desc.textContent = task.description;
    card.append(desc);
  } else if (!isCU) {
    const ph = document.createElement('button');
    ph.className = 'fx-desc-empty';
    ph.textContent = 'Add a description';
    ph.addEventListener('click', () => {
      focusMode = 'edit';
      render();
      const ta = focusBody.querySelector('textarea');
      if (ta) ta.focus();
    });
    card.append(ph);
  }

  // Source line for imported tasks.
  if (isCU) {
    const src = document.createElement('div');
    src.className = 'fx-source';
    src.textContent = task.listName ? `${sourceLabel} · ${task.listName}` : sourceLabel;
    card.append(src);
  }

  focusBody.append(card);

  /* ---- Zone 2: pinned action bar ---- */
  const actions = document.createElement('div');
  actions.className = 'fx-actions';
  let extraRow = null; // optional second action row (Focus layout)

  // Done toggle (shared by local and ClickUp tasks)
  const doneBtn = document.createElement('button');
  doneBtn.textContent = task.done ? 'Mark not done' : 'Mark done';
  doneBtn.addEventListener('click', async () => {
    const wasDone = task.done;
    const s = await api.toggleDone(task.id);
    if (s && !s.error) { tasks = s.tasks; settings = s.settings; }
    lastAction = { type: 'toggle', id: task.id };
    render();
    showToast(wasDone ? 'Marked not done' : 'Completed');
  });

  // Secondary: Open (ClickUp) or Edit (local)
  const secondBtn = document.createElement('button');
  secondBtn.className = 'btn-quiet';
  if (isCU) {
    secondBtn.textContent = 'Open';
    secondBtn.title = 'Open in ' + sourceLabel;
    secondBtn.addEventListener('click', () => { if (task.url) api.openExternal(task.url); });
  } else {
    secondBtn.textContent = 'Edit';
    secondBtn.addEventListener('click', () => { focusMode = 'edit'; render(); });
  }

  if (!task.done) {
    // Focus is the headline action; Mark done + (Edit/Open) sit on a second row.
    const focusBtn = document.createElement('button');
    focusBtn.className = 'btn-focus';
    focusBtn.textContent = 'Focus';
    focusBtn.addEventListener('click', () => startWork(task.id));
    actions.append(focusBtn);

    doneBtn.className = 'btn-done';
    extraRow = document.createElement('div');
    extraRow.className = 'fx-actions';
    extraRow.append(doneBtn, secondBtn);
  } else {
    doneBtn.className = 'btn-primary';
    actions.append(doneBtn, secondBtn);
  }

  /* ---- Zone 3: dim footer ---- */
  const footer = document.createElement('div');
  footer.className = 'fx-footer';

  const added = document.createElement('span');
  added.className = 'fx-added';
  if (isCU) {
    added.textContent = 'Managed in ' + sourceLabel;
  } else {
    let addedText = 'Added ' + shortDate(new Date(task.createdAt));
    if (task.done && task.completedAt) addedText += ' · Done ' + shortDate(new Date(task.completedAt));
    added.textContent = addedText;
  }
  footer.append(added);

  if (!isCU) {
    const del = document.createElement('button');
    del.className = 'fx-delete';
    del.textContent = 'Delete';
    del.addEventListener('click', () => onDelete(task));
    footer.append(del);
  }

  focusFooter.append(actions);
  if (extraRow) focusFooter.append(extraRow);
  focusFooter.append(footer);
}

// Editable form — reached via the Edit button; edits auto-save.
function buildEditForm(task) {
  focusBody.innerHTML = '';
  focusFooter.innerHTML = '';   // edit form has its own controls in the body

  const mk = (labelText, input) => {
    const wrap = document.createElement('div');
    wrap.className = 'field';
    const label = document.createElement('label');
    label.textContent = labelText;
    wrap.append(label, input);
    return wrap;
  };

  // Title
  const titleIn = document.createElement('input');
  titleIn.type = 'text';
  titleIn.value = task.title;
  titleIn.maxLength = 200;
  titleIn.addEventListener('input', () => autoSave(task.id, { title: titleIn.value.trim() }));

  // Description
  const descIn = document.createElement('textarea');
  descIn.value = task.description || '';
  descIn.placeholder = 'Add a description…';
  descIn.addEventListener('input', () => autoSave(task.id, { description: descIn.value }));

  // Deadline date + time
  const dateIn = document.createElement('input');
  dateIn.type = 'date';
  dateIn.value = task.deadline || '';
  const timeIn = document.createElement('input');
  timeIn.type = 'time';
  timeIn.value = task.deadlineTime || '';

  const saveDeadline = () => {
    if (!dateIn.value) return; // deadline is mandatory; ignore empty
    autoSave(task.id, { deadline: dateIn.value, deadlineTime: timeIn.value || null });
  };
  dateIn.addEventListener('change', saveDeadline);
  timeIn.addEventListener('change', saveDeadline);

  const dateField = mk('Deadline', dateIn);
  const timeField = mk('Time (optional)', timeIn);
  const row = document.createElement('div');
  row.className = 'field-row';
  row.append(dateField, timeField);

  // Delete
  const del = document.createElement('button');
  del.className = 'danger';
  del.textContent = 'Delete task';
  del.addEventListener('click', () => onDelete(task));

  focusBody.append(
    mk('Title', titleIn),
    mk('Description', descIn),
    row,
    del
  );
}

/* ------------------------------------------------------------------ */
/* Actions                                                             */
/* ------------------------------------------------------------------ */
async function refresh(newState) {
  if (newState && !newState.error) {
    tasks = newState.tasks;
    settings = newState.settings;
  }
  render();
}

let autoSaveTimers = {};
function autoSave(id, patch) {
  clearTimeout(autoSaveTimers[id]);
  autoSaveTimers[id] = setTimeout(async () => {
    const s = await api.updateTask(id, patch);
    // Update local copy without a full re-render (avoids stealing input focus).
    if (s && !s.error) { tasks = s.tasks; settings = s.settings; renderStrip(); }
  }, 300);
}

async function onToggle(task, li) {
  // Animate the checkbox, then let the row slide out of the Active list.
  const wasDone = task.done;
  const s = await api.toggleDone(task.id);
  if (!s || s.error) return;

  if (!wasDone && currentTab === 'active') {
    li.querySelector('.check').classList.add('checked');
    li.classList.add('done');
    li.classList.add('leaving');
    setTimeout(() => refresh(s), 260);
  } else {
    refresh(s);
  }

  lastAction = { type: 'toggle', id: task.id };
  showToast(wasDone ? 'Marked not done' : 'Completed');
}

async function onPushDeadline(task, n, unit) {
  // Several pushes in a row undo back to where you started.
  const keepBefore = lastAction && lastAction.type === 'deadline' && lastAction.id === task.id
    && toast.classList.contains('show');
  const before = keepBefore ? lastAction.before
    : { deadline: task.deadline, deadlineTime: task.deadlineTime || null };
  const next = pushedDeadline(task, n, unit);
  const s = await api.updateTask(task.id, next);
  if (!s || s.error) return;
  lastAction = { type: 'deadline', id: task.id, before };
  refresh(s);
  const d = new Date(next.deadline + 'T00:00:00');
  showToast('Pushed to ' + shortDate(d) + (next.deadlineTime ? ', ' + to12h(next.deadlineTime) : ''));
}

async function onDelete(task) {
  if (!window.confirm(`Delete "${task.title}"?`)) return;
  lastAction = { type: 'delete', task: { ...task } };
  focusId = null;
  const s = await api.deleteTask(task.id);
  refresh(s);
  showToast('Task deleted');
}

// Resolve the deadline from the selected quick-add chip.
function quickDeadline() {
  if (quickWhen === 'tomorrow') return tomorrowStr();
  if (quickWhen === 'custom') return el('qaDate').value || todayStr();
  return todayStr();
}

function setQuickWhen(when) {
  quickWhen = when;
  qaChips.querySelectorAll('.chip[data-when]').forEach((c) =>
    c.classList.toggle('is-active', c.dataset.when === when));
  qaChips.querySelector('.chip-cal').classList.toggle('is-active', when === 'custom');
}

// Clear any stale date/time selection back to the default (Today, no time).
function resetQuickDefaults() {
  el('qaDate').value = todayStr();
  el('qaTime').value = '';
  el('qaDateLabel').textContent = 'Date';
  el('qaTimeLabel').textContent = 'Time';
  setQuickWhen('today');
}

async function addFromQuickAdd(e) {
  e.preventDefault();
  const title = el('qaTitle').value.trim();
  if (!title) { el('qaTitle').focus(); return; }

  const deadline = quickDeadline();              // always valid (defaults to today)
  const time = el('qaTime').value || null;

  const s = await api.addTask({ title, deadline, deadlineTime: time });
  if (s && !s.error) {
    el('qaTitle').value = '';
    refresh(s);
    openAdd();               // keep the bar open so several can be added in a row
  }
}

// Expand the collapsed "+" into the full add bar and focus the field.
function openAdd() {
  addOpen = true;
  el('qaMain').hidden = false;
  el('qaOpen').hidden = true;
  qaChips.hidden = false;
  el('qaTitle').focus();
  requestAnimationFrame(revealCutCard);
}

// The add panel takes its own space below the list, so the list gets shorter.
// If that leaves a card half-hidden at the list's bottom edge, scroll it fully into view.
function revealCutCard() {
  const edge = taskList.getBoundingClientRect().bottom;
  for (const card of taskList.querySelectorAll('.task')) {
    const r = card.getBoundingClientRect();
    if (r.top < edge && r.bottom > edge) {
      taskList.scrollTop += r.bottom - edge + 6;
      return;
    }
  }
}

// Collapse back to the dim "+" and clear any half-set deadline.
function closeAdd() {
  addOpen = false;
  el('qaMain').hidden = true;
  qaChips.hidden = true;
  el('qaOpen').hidden = false;
  resetQuickDefaults();
}

/* ------------------------------------------------------------------ */
/* Focus mode navigation                                               */
/* ------------------------------------------------------------------ */
function enterFocus(id) {
  focusId = id;
  focusMode = 'view';   // always open in read mode first
  render();
}
function exitFocus() {
  focusId = null;
  focusMode = 'view';
  render();
}
// Back: from edit -> read view; from read view -> list.
function focusBack() {
  if (focusMode === 'edit') { focusMode = 'view'; render(); }
  else exitFocus();
}

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */
function openSettings() { showSettings = true; showGithub = false; showAbout = false; focusId = null; render(); }
function closeSettings() { showSettings = false; render(); }
function openAbout() { showAbout = true; showSettings = false; showGithub = false; focusId = null; render(); }
function closeAbout() { showAbout = false; openSettings(); } // About is reached from Settings

function renderSettings() {
  setSegment('setTheme', settings.theme);
  setSegment('setDefaultDeadline', settings.defaultDeadline);
  setSegment('setKeepDone', String(settings.keepDoneDays ?? 14));

  el('setAlwaysOnTop').checked = !!settings.alwaysOnTop;
  el('setStartAtLogin').checked = !!settings.startAtLogin;
  el('setMinimizeToTray').checked = !!settings.minimizeToTray;
  el('setHotkey').checked = !!settings.hotkeyEnabled;
  el('setLocked').checked = !!settings.locked;
  el('setSnap').checked = !!settings.snapToCorners;
  el('setHideTaskbar').checked = !!settings.hideFromTaskbar;
  el('setNotifications').checked = !!settings.notifications;
  el('setClickupToken').value = settings.clickupToken || '';
  const gcConnected = !!settings.classroomRefreshToken;
  el('btnGcConnect').textContent = gcConnected ? 'Reconnect' : 'Connect with Google';
  el('btnGcDisconnect').hidden = !gcConnected;
  // If the sign-in expired (no token but imported tasks remain), prompt a reconnect.
  if (!gcConnected && tasks.some((t) => t.source === 'classroom')) {
    el('gcStatus').textContent = 'Classroom sign-in expired — reconnect to refresh your assignments.';
  }
}

function setSegment(containerId, value) {
  document.querySelectorAll('#' + containerId + ' .seg').forEach((b) =>
    b.classList.toggle('is-active', b.dataset.value === value));
}

function bindSegment(containerId, cb) {
  document.querySelectorAll('#' + containerId + ' .seg').forEach((b) =>
    b.addEventListener('click', () => cb(b.dataset.value)));
}

// Persist a setting, sync local state, and re-render.
async function applySettingAndRender(key, value) {
  const s = await api.setSetting(key, value);
  if (s && !s.error) { tasks = s.tasks; settings = s.settings; }
  render();
}

/* ------------------------------------------------------------------ */
/* GitHub panel                                                        */
/* ------------------------------------------------------------------ */
const GH_STALE_MS = 5 * 60 * 1000; // re-fetch only if the cache is older than this
let githubFetchedAt = 0;
let githubLoading = false;

function openGithub() {
  showGithub = true;
  showSettings = false;
  showAbout = false;
  focusId = null;
  render();  // shows cached data instantly (or a loading message if none yet)
  // Only hit the API when there's no cache or it's stale.
  if (!githubData || Date.now() - githubFetchedAt > GH_STALE_MS) loadGithub();
}
function closeGithub() { showGithub = false; render(); }

async function loadGithub() {
  if (githubLoading) return;
  githubLoading = true;
  const r = await api.fetchGithub();
  githubLoading = false;
  githubData = r;
  if (r && r.ok) githubFetchedAt = Date.now();
  if (showGithub) renderGithub();
  renderChrome(); // refresh the unread badge
}

function renderGithub() {
  githubBody.innerHTML = '';
  if (!githubData) {
    githubBody.append(ghMessage('Loading…'));
    return;
  }
  if (!githubData.ok) {
    githubBody.append(ghMessage('GitHub error: ' + githubData.error));
    return;
  }

  const prs = githubData.prs || [];
  const notifs = githubData.notifications || [];

  // My PRs, grouped by who has to act next.
  if (!prs.length) {
    githubBody.append(ghSection('My pull requests', [ghMessage('No open PRs')]));
  } else {
    const groups = { needs: [], ready: [], waiting: [], idle: [] };
    for (const pr of prs) groups[prState(pr).group].push(pr);
    for (const g of PR_GROUPS) {
      const list = groups[g.key];
      if (!list.length) continue;
      githubBody.append(ghSection(`${g.title} · ${list.length}`, list.map(buildPrRow), null, g.key));
    }
  }

  let clearAll = null;
  if (notifs.length) {
    clearAll = document.createElement('button');
    clearAll.className = 'gh-clear-all';
    clearAll.textContent = 'Clear all';
    clearAll.title = 'Mark all of these as read on GitHub';
    clearAll.addEventListener('click', () => clearGithubNotifs(notifs.map((n) => n.id)));
  }
  const rows = notifs.length ? notifs.map(buildNotifRow) : [ghMessage('Nothing new')];
  if (githubData.clearError) rows.unshift(ghMessage(githubData.clearError));
  githubBody.append(ghSection(`For me${notifs.length ? ' · ' + notifs.length : ''}`, rows, clearAll));
  requestAnimationFrame(fitBranches);
}

const PR_GROUPS = [
  { key: 'needs', title: 'Needs you' },
  { key: 'ready', title: 'Ready to merge' },
  { key: 'waiting', title: 'Waiting on others' },
  { key: 'idle', title: 'No action needed' }
];

// Decide which group a PR belongs to and the one short reason shown for it.
function prState(pr) {
  const failing = pr.checks === 'FAILURE' || pr.checks === 'ERROR';
  const running = pr.checks === 'PENDING' || pr.checks === 'EXPECTED';
  if (pr.review === 'CHANGES_REQUESTED') return { group: 'needs', reason: 'changes requested' };
  if (failing) return { group: 'needs', reason: 'checks failing' };
  if (pr.review === 'APPROVED' && !pr.draft && !running) return { group: 'ready', reason: 'approved' };
  if (pr.review === 'REVIEW_REQUIRED') return { group: 'waiting', reason: running ? 'review pending, checks running' : 'review pending' };
  if (running) return { group: 'waiting', reason: 'checks running' };
  return { group: 'idle', reason: pr.review === 'APPROVED' ? 'approved' : '' };
}

// "AgentoBOAT/Agento-Platform" -> "Platform"; "owner/web" -> "web".
function shortRepo(full) {
  const [owner = '', name = full] = String(full).split('/');
  const parts = name.split('-');
  if (parts.length > 1 && owner.toLowerCase().startsWith(parts[0].toLowerCase())) return parts.slice(1).join('-');
  return name;
}

// "Agento: Approvals || let the first..." -> "Approvals: let the first..."
function shortTitle(title) {
  const m = /^\s*[^:|]{1,20}:\s*([^|]{1,40}?)\s*\|\|\s*(.+)$/.exec(title || '');
  return m ? `${m[1]}: ${m[2]}` : title;
}

// Mark notification threads as read on GitHub; they then drop out of "For Me".
async function clearGithubNotifs(ids) {
  if (!ids.length || !githubData) return;
  const r = await api.markGithubRead(ids);
  const cleared = new Set(r.cleared || []);
  githubData.notifications = (githubData.notifications || []).filter((n) => !cleared.has(n.id));
  githubData.clearError = r.ok ? null : 'Could not clear: ' + r.error;
  if (showGithub) renderGithub();
  renderChrome();
}

function ghSection(title, rows, action, tone) {
  const wrap = document.createElement('div');
  wrap.className = 'gh-section';
  const h = document.createElement('div');
  h.className = 'gh-section-head' + (tone ? ' tone-' + tone : '');
  const t = document.createElement('span');
  t.textContent = title;
  h.append(t);
  if (action) h.append(action);
  wrap.append(h, ...rows);
  return wrap;
}

function ghMessage(text) {
  const p = document.createElement('p');
  p.className = 'gh-empty';
  p.textContent = text;
  return p;
}

// One flat row per PR: a dot for its group, the title, and one dim line of facts.
function buildPrRow(pr) {
  const st = prState(pr);
  const row = document.createElement('div');
  row.className = 'gh-row tone-' + st.group;
  row.title = pr.title + (pr.head ? `\n${pr.head} → ${pr.base}` : '');
  row.addEventListener('click', () => api.openExternal(pr.url));

  const dot = document.createElement('span');
  dot.className = 'gh-dot';

  const main = document.createElement('div');
  main.className = 'gh-row-main';
  const title = document.createElement('div');
  title.className = 'gh-row-title';
  title.textContent = shortTitle(pr.title);

  // Line 2: "reason · repo #n". Line 3: "branch → target" on the left, your status on the right.
  // Only the branch name gives way when space is short (cut in the middle).
  const meta = document.createElement('div');
  meta.className = 'gh-row-meta';
  const part = (cls, text) => {
    const el = document.createElement('span');
    el.className = cls;
    el.textContent = text;
    meta.append(el);
    return el;
  };
  if (st.reason) part('gh-meta-item gh-reason', st.reason);
  if (pr.draft) part('gh-meta-item', 'draft');
  const place = part('gh-meta-item gh-place', '');
  const repo = document.createElement('span');
  repo.className = 'gh-place-repo';
  repo.textContent = shortRepo(pr.repo);
  const num = document.createElement('span');
  num.className = 'gh-place-num';
  num.textContent = `#${pr.number}`;
  place.append(repo, num);
  const where = document.createElement('div');
  where.className = 'gh-row-where';
  if (pr.head) {
    const branch = document.createElement('span');
    branch.className = 'gh-branch';
    const head = document.createElement('span');
    head.className = 'gh-branch-head';
    head.dataset.full = pr.head;
    head.textContent = pr.head;
    const base = document.createElement('span');
    base.className = 'gh-branch-base';
    base.textContent = `→ ${pr.base}`;
    branch.append(head, base);
    where.append(branch);
  }
  where.append(statusBadge(pr.url));

  main.append(title, meta, where);
  row.append(dot, main);
  return row;
}

// CSS can only cut text at the end, which would hide the useful tail of a branch name.
// After drawing, shorten each branch that doesn't fit by cutting its middle: "feat/rate…header".
function fitBranches() {
  // A meta part that wrapped to the start of a new line drops its leading "·".
  for (const meta of githubBody.querySelectorAll('.gh-row-meta')) {
    let prevTop = null;
    for (const item of meta.querySelectorAll('.gh-meta-item')) {
      item.classList.toggle('line-start', prevTop !== null && item.offsetTop > prevTop);
      prevTop = item.offsetTop;
    }
  }
  for (const head of githubBody.querySelectorAll('.gh-branch-head')) {
    const full = head.dataset.full;
    head.textContent = full;
    if (head.scrollWidth <= head.clientWidth) continue;
    let lo = 2, hi = full.length - 1, best = '…';
    while (lo <= hi) {
      const keep = (lo + hi) >> 1;
      head.textContent = full.slice(0, Math.ceil(keep / 2)) + '…' + full.slice(full.length - Math.floor(keep / 2));
      if (head.scrollWidth <= head.clientWidth) { best = head.textContent; lo = keep + 1; } else hi = keep - 1;
    }
    head.textContent = best;
  }
}

function ghNumber(url) {
  const m = /\/(?:pull|issues|discussions)\/(\d+)/.exec(url || '');
  return m ? '#' + m[1] : '';
}

const GH_TYPE = { PullRequest: 'PR', Issue: 'issue', Discussion: 'discussion', Commit: 'commit', Release: 'release' };

function ghReason(n) {
  const what = GH_TYPE[n.type] || 'thread';
  if (n.reason === 'mention') return 'Mentioned you';
  if (n.reason === 'team_mention') return 'Team mention';
  if (n.reason === 'comment') return 'New comment';
  if (n.reason === 'review_requested') return 'Review requested';
  if (n.reason === 'author') return `Activity on your ${what}`;
  return n.reason;
}

// Who said what comes first; the item it belongs to sits in the dim line below.
function buildNotifRow(n) {
  const row = document.createElement('div');
  row.className = 'gh-row gh-notif';
  row.title = (n.by && n.text ? `@${n.by}: ${n.text}

` : '') + n.title;
  row.addEventListener('click', () => api.openExternal(n.activityUrl || n.url));

  const main = document.createElement('div');
  main.className = 'gh-row-main';
  const title = document.createElement('div');
  title.className = 'gh-row-title';
  if (n.by && n.text) {
    const who = document.createElement('span');
    who.className = 'gh-who';
    who.textContent = '@' + n.by + ': ';
    title.append(who, n.text);
  } else {
    title.textContent = shortTitle(n.title);
  }

  const meta = document.createElement('div');
  meta.className = 'gh-row-meta';
  const facts = [ghAgo(n.updatedAt), `${shortRepo(n.repo)} ${ghNumber(n.url)}`.trim()];
  if (!(n.by && n.text)) facts.push(ghReason(n));
  const text = document.createElement('span');
  text.className = 'gh-row-facts';
  text.textContent = facts.filter(Boolean).join(' · ');
  meta.append(text);
  main.append(title, meta);

  const read = document.createElement('button');
  read.className = 'gh-read';
  read.textContent = '✓';
  read.title = 'Mark as read on GitHub';
  read.setAttribute('aria-label', 'Mark as read');
  read.addEventListener('click', (e) => { e.stopPropagation(); clearGithubNotifs([n.id]); });

  row.append(main, read);
  return row;
}

function ghAgo(iso) {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (!(mins >= 0)) return '';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.round(hrs / 24)}d ago`;
}

/* ------------------------------------------------------------------ */
/* Personal status badges (local only, never sent to GitHub/ClickUp)   */
/* ------------------------------------------------------------------ */
const STATUS_PRESETS = [
  { kind: 'progress', label: 'In progress' },
  { kind: 'next', label: 'Next up' },
  { kind: 'hold', label: 'On hold' },
  { kind: 'waiting', label: 'Waiting on someone' },
  { kind: 'blocked', label: 'Blocked' }
];
let statusPicker = null;

function statusOf(key) {
  return (settings.statuses || {})[key] || null;
}

async function setStatus(key, value) {
  const map = { ...(settings.statuses || {}) };
  if (value) map[key] = value;
  else delete map[key];
  const s = await api.setSetting('statuses', map);
  if (s && !s.error) { tasks = s.tasks; settings = s.settings; }
  render();
}

function statusBadge(key) {
  const st = statusOf(key);
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'status-badge st-' + (st ? st.kind : 'empty');
  b.textContent = st ? st.label : '+ Status';
  b.title = st ? 'Change status' : 'Set a status';
  b.addEventListener('click', (e) => { e.stopPropagation(); openStatusPicker(key, b); });
  return b;
}

function closeStatusPicker() {
  if (statusPicker) { statusPicker.remove(); statusPicker = null; }
}

function openStatusPicker(key, anchor) {
  closeStatusPicker();
  const current = statusOf(key);
  const menu = document.createElement('div');
  menu.className = 'more-menu status-picker';
  menu.addEventListener('click', (e) => e.stopPropagation());

  const choose = (value) => { closeStatusPicker(); setStatus(key, value); };

  for (const p of STATUS_PRESETS) {
    const item = document.createElement('button');
    item.className = 'menu-item';
    const left = document.createElement('span');
    left.className = 'status-item';
    const dot = document.createElement('span');
    dot.className = 'status-dot st-' + p.kind;
    left.append(dot, p.label);
    const mark = document.createElement('span');
    mark.className = 'menu-state';
    mark.textContent = current && current.kind === p.kind ? '✓' : '';
    item.append(left, mark);
    item.addEventListener('click', () => choose({ kind: p.kind, label: p.label }));
    menu.append(item);
  }

  const sep = document.createElement('div');
  sep.className = 'menu-sep';
  const input = document.createElement('input');
  input.className = 'status-custom';
  input.placeholder = 'Custom status, then Enter';
  input.maxLength = 30;
  if (current && current.kind === 'custom') input.value = current.label;
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const v = input.value.trim();
      if (v) choose({ kind: 'custom', label: v });
    }
  });
  menu.append(sep, input);

  if (current) {
    const clear = document.createElement('button');
    clear.className = 'menu-item status-clear';
    clear.textContent = 'Clear status';
    clear.addEventListener('click', () => choose(null));
    const sep2 = document.createElement('div');
    sep2.className = 'menu-sep';
    menu.append(sep2, clear);
  }

  document.body.append(menu);
  const r = anchor.getBoundingClientRect();
  const left = Math.max(8, Math.min(r.left, window.innerWidth - menu.offsetWidth - 8));
  let top = r.bottom + 4;
  if (top + menu.offsetHeight > window.innerHeight - 8) top = Math.max(8, r.top - menu.offsetHeight - 4);
  menu.style.left = left + 'px';
  menu.style.top = top + 'px';
  statusPicker = menu;
}

/* ------------------------------------------------------------------ */
/* Undo toast                                                          */
/* ------------------------------------------------------------------ */
function showToast(message) {
  toastMsg.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, 5000);
}

function hideToast() {
  toast.classList.remove('show');
}

async function doUndo() {
  if (!lastAction) return;
  if (lastAction.type === 'toggle') {
    const s = await api.toggleDone(lastAction.id);
    refresh(s);
  } else if (lastAction.type === 'delete') {
    const s = await api.addTask({
      title: lastAction.task.title,
      description: lastAction.task.description,
      deadline: lastAction.task.deadline,
      deadlineTime: lastAction.task.deadlineTime
    });
    refresh(s);
  } else if (lastAction.type === 'deadline') {
    const s = await api.updateTask(lastAction.id, lastAction.before);
    refresh(s);
  }
  lastAction = null;
  hideToast();
}

/* ------------------------------------------------------------------ */
/* Drag to reorder (within same deadline day)                          */
/* ------------------------------------------------------------------ */
function sameDay(a, b) {
  return a.deadline === b.deadline;
}

function enableDrag(li, grip, task) {
  grip.setAttribute('draggable', 'true');

  grip.addEventListener('dragstart', (e) => {
    dragId = task.id;
    li.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
  });
  grip.addEventListener('dragend', () => {
    dragId = null;
    li.classList.remove('dragging');
    document.querySelectorAll('.drop-target').forEach((n) => n.classList.remove('drop-target'));
  });

  li.addEventListener('dragover', (e) => {
    if (!dragId || dragId === task.id) return;
    const src = tasks.find((t) => t.id === dragId);
    if (!src || !sameDay(src, task)) return; // only reorder within the same day
    e.preventDefault();
    li.classList.add('drop-target');
  });
  li.addEventListener('dragleave', () => li.classList.remove('drop-target'));
  li.addEventListener('drop', (e) => {
    e.preventDefault();
    li.classList.remove('drop-target');
    if (!dragId || dragId === task.id) return;
    const src = tasks.find((t) => t.id === dragId);
    if (!src || !sameDay(src, task)) return;
    reorderWithinDay(src, task);
  });
}

async function reorderWithinDay(src, target) {
  // Build the new order for the group sharing this deadline day.
  const group = visibleTasks().filter((t) => t.deadline === target.deadline && !t.done);
  const ids = group.map((t) => t.id).filter((id) => id !== src.id);
  const targetIndex = ids.indexOf(target.id);
  ids.splice(targetIndex, 0, src.id);
  const s = await api.reorderTasks(ids);
  refresh(s);
}

/* ------------------------------------------------------------------ */
/* Tabs / filters wiring                                               */
/* ------------------------------------------------------------------ */
function setTab(tab) {
  currentTab = tab;
  document.querySelectorAll('.tab').forEach((b) =>
    b.classList.toggle('is-active', b.dataset.tab === tab));
  if (currentFilter === 'urgent') currentFilter = 'all'; // leave the strip's urgent view
  focusId = null;
  render();
}

// Today / Week are toggles: pressing the active one again shows everything.
function setFilter(filter) {
  currentFilter = currentFilter === filter ? 'all' : filter;
  render();
}

function setSource(source) {
  currentSource = source;
  render();
}

// Clicking the strip shows just the urgent tasks (overdue + due today).
function showUrgent() {
  const hasUrgent = tasks.some((t) => !t.done &&
    (urgency(t) === 'overdue' || urgency(t) === 'today'));
  if (!hasUrgent) return;
  // Leave whatever panel is open and go back to the list.
  showSettings = false;
  showGithub = false;
  showAbout = false;
  focusId = null;
  currentSource = 'all';  // urgent view spans every source
  currentTab = 'active';
  document.querySelectorAll('.tab').forEach((b) =>
    b.classList.toggle('is-active', b.dataset.tab === 'active'));
  currentFilter = 'urgent';
  el('filterPanel').hidden = true; // collapse the filter panel when drilling into urgent
  render();
}

/* ------------------------------------------------------------------ */
/* Wiring                                                              */
/* ------------------------------------------------------------------ */
function wire() {
  // Window controls
  // ⋮ overflow menu open/close
  el('moreBtn').addEventListener('click', (e) => {
    e.stopPropagation();
    el('moreMenu').hidden = !el('moreMenu').hidden;
  });
  document.addEventListener('click', (e) => {
    closeStatusPicker();
    if (!el('moreMenu').hidden && !el('moreMenu').contains(e.target) && e.target !== el('moreBtn')) {
      el('moreMenu').hidden = true;
    }
  });
  // Any menu item closes the menu after it runs.
  el('moreMenu').querySelectorAll('.menu-item').forEach((b) =>
    b.addEventListener('click', () => { el('moreMenu').hidden = true; }));

  // Filter toggle — reveal the filter/source row only when wanted.
  el('filterToggle').addEventListener('click', () => {
    el('filterPanel').hidden = !el('filterPanel').hidden;
  });

  el('compactBtn').addEventListener('click', () => {
    el('moreMenu').hidden = true;  // compact strips chrome; close the menu
    compact = !compact;
    if (compact) {
      // Compact shows open tasks; remember the current tab/filter to restore later.
      prevTab = currentTab;
      prevFilter = currentFilter;
      currentTab = 'active';
      currentFilter = 'all';
      showSettings = false;
      showGithub = false;
      showAbout = false;
      focusId = null;
    } else {
      currentTab = prevTab || 'active';
      currentFilter = prevFilter || 'all';
      document.querySelectorAll('.tab').forEach((b) =>
        b.classList.toggle('is-active', b.dataset.tab === currentTab));
    }
    api.setCompact(compact);
    render();
  });
  el('minBtn').addEventListener('click', () => {
    // With no taskbar entry, minimize would vanish the window — hide to tray instead.
    if (settings.hideFromTaskbar) api.hide();
    else api.minimize();
  });
  el('closeBtn').addEventListener('click', () => api.hide());
  el('pinBtn').addEventListener('click', async () => {
    await api.toggleAlwaysOnTop();
    const s = await api.getState();
    refresh(s);
  });
  el('themeBtn').addEventListener('click', async () => {
    const next = settings.theme === 'dark' ? 'light' : 'dark';
    const s = await api.setSetting('theme', next);
    refresh(s);
  });
  el('lockBtn').addEventListener('click', () => applySettingAndRender('locked', !settings.locked));
  el('syncBtn').addEventListener('click', async () => {
    showToast('Syncing…');
    const parts = [];
    let failed = false, expiredMsg = null;
    if (settings.clickupToken) {
      const r = await api.syncClickup();
      if (r && r.ok) parts.push(`ClickUp ${r.count}`); else failed = true;
    }
    if (settings.classroomRefreshToken) {
      const r = await api.classroomSync();
      if (r && r.ok) parts.push(`Classroom ${r.count}`);
      else { failed = true; if (r && r.expired) expiredMsg = 'Classroom sign-in expired — reconnect in Settings'; }
    }
    const s = await api.getState();
    if (s && !s.error) { tasks = s.tasks; settings = s.settings; }
    render();
    let msg;
    if (expiredMsg) msg = expiredMsg;
    else if (!parts.length) msg = failed ? 'Sync failed' : 'Nothing to sync';
    else msg = 'Synced ' + parts.join(' · ') + (failed ? ' (some errors)' : '');
    showToast(msg);
  });

  // Tabs
  document.querySelectorAll('.tab').forEach((b) =>
    b.addEventListener('click', () => setTab(b.dataset.tab)));

  // Filters
  document.querySelectorAll('.filter').forEach((b) =>
    b.addEventListener('click', () => setFilter(b.dataset.filter)));

  // Source filter
  document.querySelectorAll('.source').forEach((b) =>
    b.addEventListener('click', () => setSource(b.dataset.source)));

  // Strip -> show all urgent tasks
  strip.addEventListener('click', showUrgent);

  // Quick-add
  el('quickAdd').addEventListener('submit', addFromQuickAdd);

  // Clicking dead space inside the bar (gaps/padding) must not blur the field.
  quickAdd.addEventListener('mousedown', (e) => {
    if (!e.target.closest('input, button, label, textarea')) e.preventDefault();
  });

  // Reveal the deadline chips while the add bar is in use; hide + reset when idle.
  let qaBlurTimer = null;
  let qaPickerOpen = false;

  el('qaOpen').addEventListener('click', openAdd);

  quickAdd.addEventListener('focusin', () => {
    clearTimeout(qaBlurTimer);
    if (addOpen) qaChips.hidden = false;
  });
  quickAdd.addEventListener('focusout', () => {
    clearTimeout(qaBlurTimer);
    qaBlurTimer = setTimeout(() => {
      if (qaPickerOpen) return;                          // a date/time picker is open — keep open
      if (quickAdd.contains(document.activeElement)) return; // focus still in the bar
      if (el('qaTitle').value.trim()) return;            // mid-typing a task
      closeAdd();                                        // collapse back to the dim "+"
    }, 200);
  });

  qaChips.querySelectorAll('.chip[data-when]').forEach((c) =>
    c.addEventListener('click', () => { setQuickWhen(c.dataset.when); el('qaTitle').focus(); }));

  // Date / Time chips: any click opens the picker (anchored at the chip), consistently.
  const forcePicker = (input) => { qaPickerOpen = true; try { input.showPicker(); } catch (e) { /* native still focuses */ } };
  el('qaDate').addEventListener('click', () => forcePicker(el('qaDate')));
  el('qaTime').addEventListener('click', () => forcePicker(el('qaTime')));
  [el('qaDate'), el('qaTime')].forEach((inp) =>
    inp.addEventListener('blur', () => { qaPickerOpen = false; }));
  el('qaDate').addEventListener('change', () => {
    qaPickerOpen = false;
    if (el('qaDate').value) {
      setQuickWhen('custom');
      el('qaDateLabel').textContent = shortDate(new Date(el('qaDate').value + 'T00:00'));
    }
  });
  el('qaTime').addEventListener('change', () => {
    qaPickerOpen = false;
    el('qaTimeLabel').textContent = el('qaTime').value ? to12h(el('qaTime').value) : 'Time';
  });

  // Focus back
  el('backBtn').addEventListener('click', focusBack);

  // Settings open/close
  el('settingsBtn').addEventListener('click', openSettings);
  el('settingsBack').addEventListener('click', closeSettings);

  // About / Credits
  el('btnAbout').addEventListener('click', openAbout);
  el('aboutBack').addEventListener('click', closeAbout);
  document.querySelectorAll('.about-link').forEach((b) =>
    b.addEventListener('click', () => api.openExternal(b.dataset.url)));

  // GitHub panel
  el('githubBtn').addEventListener('click', openGithub);
  el('githubBack').addEventListener('click', closeGithub);
  el('githubRefresh').addEventListener('click', () => { githubData = null; renderGithub(); loadGithub(); });
  el('setGithubToken').addEventListener('change', (e) =>
    applySettingAndRender('githubToken', e.target.value.trim()));

  // Settings — segments
  bindSegment('setTheme', (v) => applySettingAndRender('theme', v));
  bindSegment('setDefaultDeadline', (v) => applySettingAndRender('defaultDeadline', v));
  bindSegment('setKeepDone', (v) => applySettingAndRender('keepDoneDays', Number(v)));

  // Settings — toggles
  el('setAlwaysOnTop').addEventListener('change', (e) => applySettingAndRender('alwaysOnTop', e.target.checked));
  el('setStartAtLogin').addEventListener('change', (e) => applySettingAndRender('startAtLogin', e.target.checked));
  el('setMinimizeToTray').addEventListener('change', (e) => applySettingAndRender('minimizeToTray', e.target.checked));
  el('setHotkey').addEventListener('change', (e) => applySettingAndRender('hotkeyEnabled', e.target.checked));
  el('setLocked').addEventListener('change', (e) => applySettingAndRender('locked', e.target.checked));
  el('setSnap').addEventListener('change', (e) => applySettingAndRender('snapToCorners', e.target.checked));
  el('setHideTaskbar').addEventListener('change', (e) => applySettingAndRender('hideFromTaskbar', e.target.checked));
  el('setNotifications').addEventListener('change', (e) => applySettingAndRender('notifications', e.target.checked));

  // Settings — data management
  el('btnClearCompleted').addEventListener('click', async () => {
    const s = await api.clearCompleted();
    refresh(s);
  });
  el('btnOpenFolder').addEventListener('click', () => api.openDataFolder());

  // Settings — Google Classroom (built-in app credentials; users just sign in)
  el('btnGcConnect').addEventListener('click', async () => {
    const status = el('gcStatus');
    status.textContent = 'Opening Google sign-in in your browser…';
    const r = await api.classroomConnect();
    const s = await api.getState();
    if (s && !s.error) { tasks = s.tasks; settings = s.settings; }
    render();
    status.textContent = r.ok ? 'Connected to Google Classroom.' : ('Connect failed: ' + (r.error || 'unknown error'));
  });
  el('btnGcDisconnect').addEventListener('click', async () => {
    const r = await api.classroomDisconnect();
    const s = await api.getState();
    if (s && !s.error) { tasks = s.tasks; settings = s.settings; }
    render();
    el('gcStatus').textContent = 'Disconnected from Google Classroom.';
  });

  // Settings — ClickUp
  el('setClickupToken').addEventListener('change', (e) =>
    applySettingAndRender('clickupToken', e.target.value.trim()));
  el('btnSyncClickup').addEventListener('click', async () => {
    const status = el('clickupStatus');
    status.textContent = 'Syncing…';
    const r = await api.syncClickup();
    if (r && r.ok) {
      const s = await api.getState();
      if (s && !s.error) { tasks = s.tasks; settings = s.settings; }
      render();
      status.textContent = `Imported ${r.count} task${r.count === 1 ? '' : 's'} from ClickUp.`;
    } else {
      status.textContent = 'Sync failed: ' + (r ? r.error : 'unknown error');
    }
  });
  el('btnDeleteAll').addEventListener('click', async () => {
    if (window.confirm('Delete all tasks? This cannot be undone.')) {
      const s = await api.deleteAll();
      refresh(s);
    }
  });

  // Toast undo / dismiss
  el('toastUndo').addEventListener('click', doUndo);
  el('toastClose').addEventListener('click', hideToast);

  // Focus session overlay
  el('workDone').addEventListener('click', finishWork);
  el('workExit').addEventListener('click', stopWork);

  // Branch names are shortened to the row's width, so redo it when the window resizes.
  window.addEventListener('resize', () => { if (showGithub) fitBranches(); });

  // Keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    const typing = /INPUT|TEXTAREA/.test(document.activeElement.tagName);

    if (e.key === 'Escape') {
      if (statusPicker) { closeStatusPicker(); return; }
      if (!el('moreMenu').hidden) { el('moreMenu').hidden = true; return; }
      if (addOpen) { closeAdd(); return; }
      if (!el('filterPanel').hidden) { el('filterPanel').hidden = true; return; }
      if (workId) stopWork();
      else if (showAbout) closeAbout();
      else if (showGithub) closeGithub();
      else if (showSettings) closeSettings();
      else if (focusId) focusBack();
      return;
    }

    // "n" opens the collapsed add bar (when not already typing and on the list).
    if (!typing && !e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'n') {
      if (!showSettings && !showGithub && !showAbout && !focusId && !workId) {
        e.preventDefault();
        openAdd();
        return;
      }
    }

    if (e.key === 'Delete' && focusId && !typing) {
      const t = tasks.find((x) => x.id === focusId);
      if (t && t.source !== 'clickup' && t.source !== 'classroom') onDelete(t); // imported tasks can't be deleted locally
      return;
    }

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      doUndo();
      return;
    }

    if ((e.ctrlKey || e.metaKey) && ['1', '2'].includes(e.key)) {
      e.preventDefault();
      setTab(e.key === '1' ? 'active' : 'done');
    }
  });

  // React to state pushed from main (e.g. tray menu toggles). Never rebuild the
  // edit form from under the user's cursor — just refresh the ambient chrome.
  api.onStateChanged((s) => {
    tasks = s.tasks;
    settings = s.settings;
    if (focusMode === 'edit' && focusId) { renderStrip(); renderChrome(); }
    else render();
  });
}

/* ------------------------------------------------------------------ */
/* Boot                                                               */
/* ------------------------------------------------------------------ */
async function init() {
  wire();
  el('qaDate').value = todayStr(); // start the custom date picker at today

  const s = await api.getState();
  if (s && !s.error) { tasks = s.tasks; settings = s.settings; }

  // Apply saved defaults
  currentTab = 'active';
  document.querySelectorAll('.tab').forEach((b) =>
    b.classList.toggle('is-active', b.dataset.tab === currentTab));
  quickWhen = settings.defaultDeadline || 'today';
  setQuickWhen(quickWhen);

  // Re-render if the OS theme flips while we're following it.
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (settings.theme === 'system') renderChrome();
  });

  render();
  el('qaTitle').focus();

  // Prime the GitHub badge in the background, then keep it fresh.
  if (settings.githubToken) loadGithub();
  setInterval(() => { if (settings.githubToken) loadGithub(); }, GH_STALE_MS);
}

init();

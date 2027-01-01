const $ = id => document.getElementById(id);
const COLORS = ['#3F5F75', '#2F6F4E', '#8A5A2B', '#7A3E6D', '#A3342B', '#2C6E8A', '#5C6B3A', '#6D4C41'];
const STATE_VERSION = 3;

let state = emptyState();
let filters = { categories: [], domains: [], tags: [] };
let view = 'combined';
let sortMode = 'urgent';
const SORT_LABELS = { urgent: 'דחופות קודם', date: 'לפי תאריך', name: 'לפי שם' };
let draft = emptyDraft();
let editing = null;
let db = null;
let pick = null;
let manageKind = 'categories';
let settingsOpen = false;
let manageEditId = null;
let manageColor = COLORS[0];

const req = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const store = mode => db.transaction('kv', mode).objectStore('kv');

function emptyState() {
  return { version: STATE_VERSION, tasks: [], categories: [], domains: [], tags: [] };
}

function emptyDraft() {
  return { title: '', categoryId: '', domainId: '', tagIds: [], urgent: false, date: '', subtasks: [] };
}

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}

function byId(list, id) {
  return list.find(item => item.id === id) || null;
}

function named(list) {
  return list.slice().sort((a, b) => a.name.localeCompare(b.name, 'he'));
}

function today() {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return now.getFullYear() + '-' + month + '-' + day;
}

function isFuture(task) {
  return !!task.date && task.date > today();
}

function isDueScheduled(task) {
  return !!task.date && task.date <= today() && !task.done;
}

function formatDate(value) {
  const [year, month, day] = value.split('-').map(Number);
  return new Intl.DateTimeFormat('he-IL', { day: 'numeric', month: 'short' }).format(new Date(year, month - 1, day));
}

function ensureNamed(list, name, color) {
  const clean = String(name || '').trim();
  if (!clean) return null;
  const found = list.find(item => item.name === clean);
  if (found) return found;
  const item = { id: uid(), name: clean, color: color || COLORS[list.length % COLORS.length] };
  list.push(item);
  return item;
}

function normalizeItem(item, withColor) {
  if (!item || typeof item.name !== 'string' || !item.name.trim()) return null;
  const next = { id: typeof item.id === 'string' && item.id ? item.id : uid(), name: item.name.trim() };
  if (withColor) next.color = typeof item.color === 'string' && item.color ? item.color : COLORS[0];
  return next;
}

function normalizeSubtasks(list) {
  return (Array.isArray(list) ? list : []).flatMap(item => {
    if (!item || typeof item.title !== 'string' || !item.title.trim()) return [];
    return [{ id: typeof item.id === 'string' && item.id ? item.id : uid(), title: item.title.trim(), done: !!item.done }];
  });
}

function normalizeDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : '';
}

function optionalId(items, id, name) {
  const existing = byId(items, id);
  if (existing) return existing.id;
  const created = ensureNamed(items, name, COLORS[items.length % COLORS.length]);
  return created ? created.id : '';
}

function migrateTasks(tasks, categories, domains, tags) {
  return (Array.isArray(tasks) ? tasks : []).flatMap(task => {
    if (!task || typeof task.title !== 'string') return [];
    const categoryId = optionalId(categories, task.categoryId, task.topic || task.category);
    const domainId = optionalId(domains, task.domainId, task.type || task.domain);
    const tagIds = Array.isArray(task.tagIds)
      ? task.tagIds.filter(id => byId(tags, id))
      : (Array.isArray(task.tags) ? task.tags.map(name => ensureNamed(tags, name)).filter(Boolean).map(tag => tag.id) : []);
    const subtasks = normalizeSubtasks(task.subtasks);
    return [{
      id: task.id || uid(),
      title: task.title.trim(),
      categoryId,
      domainId,
      tagIds: [...new Set(tagIds)],
      urgent: !!task.urgent,
      done: !!task.done,
      date: normalizeDate(task.date),
      subtasks
    }];
  }).filter(task => task.title);
}

function normalizeState(raw) {
  const next = emptyState();
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : { tasks: raw };
  next.categories = (Array.isArray(source.categories) ? source.categories : []).map(item => normalizeItem(item, true)).filter(Boolean);
  next.domains = (Array.isArray(source.domains) ? source.domains : []).map(item => normalizeItem(item, true)).filter(Boolean);
  next.tags = (Array.isArray(source.tags) ? source.tags : []).map(item => normalizeItem(item, false)).filter(Boolean);
  next.tasks = migrateTasks(source.tasks, next.categories, next.domains, next.tags);
  return next;
}

function save() {
  const tx = db.transaction('kv', 'readwrite');
  tx.objectStore('kv').put(state, 'state');
  tx.objectStore('kv').put(state.tasks, 'tasks');
  tx.onabort = () => alert('השמירה נכשלה. כדאי לשמור גיבוי ולפנות מקום בטלפון.');
  render();
}

function matchesFilters(task) {
  if (filters.categories.length && !filters.categories.includes(task.categoryId)) return false;
  if (filters.domains.length && !filters.domains.includes(task.domainId)) return false;
  if (filters.tags.length && !filters.tags.every(id => task.tagIds.includes(id))) return false;
  return true;
}

function visibleTasks() {
  return state.tasks.filter(task => matchesFilters(task) && (view !== 'open' || !task.done));
}

function renderFilters() {
  const buttons = [
    ['view-combined', view === 'combined', 'משולב'],
    ['view-open', view === 'open', 'כל המשימות'],
    ['view-categories', view === 'categories', filters.categories.length ? 'קטגוריות · ' + filters.categories.length : 'קטגוריות'],
    ['view-domains', view === 'domains', filters.domains.length ? 'נושאים · ' + filters.domains.length : 'נושאים'],
    ['view-tags', filters.tags.length > 0, filters.tags.length ? 'תגיות · ' + filters.tags.length : 'תגיות']
  ];
  for (const [id, pressed, label] of buttons) {
    const button = $(id);
    button.setAttribute('aria-pressed', pressed ? 'true' : 'false');
    button.textContent = label;
  }
  const chips = $('active-filters');
  chips.replaceChildren();
  const entries = [
    ...filters.categories.map(id => ['categories', id, byId(state.categories, id)]),
    ...filters.domains.map(id => ['domains', id, byId(state.domains, id)]),
    ...filters.tags.map(id => ['tags', id, byId(state.tags, id)])
  ].filter(([, , item]) => item);
  chips.hidden = !entries.length;
  for (const [kind, id, item] of entries) {
    const chip = el('span', '', 'chip');
    if (item.color) {
      const dot = el('span', '', 'dot');
      dot.style.background = item.color;
      chip.append(dot);
    }
    chip.append(document.createTextNode(item.name));
    const remove = el('button', '×');
    remove.type = 'button';
    remove.setAttribute('aria-label', 'הסרת סינון ' + item.name);
    remove.onclick = () => {
      filters[kind] = filters[kind].filter(value => value !== id);
      render();
    };
    chip.append(remove);
    chips.append(chip);
  }
}

function groupKey(task) {
  return view === 'domains' ? task.domainId : task.categoryId;
}

function groupList() {
  return view === 'domains' ? state.domains : state.categories;
}

function sortTasks(tasks) {
  return tasks.slice().sort((a, b) => {
    const done = a.done - b.done;
    if (done) return done;
    if (sortMode === 'name') return a.title.localeCompare(b.title, 'he');
    if (sortMode === 'date') {
      if (a.date && b.date) return a.date.localeCompare(b.date) || a.title.localeCompare(b.title, 'he');
      if (a.date) return -1;
      if (b.date) return 1;
      return a.title.localeCompare(b.title, 'he');
    }
    return b.urgent - a.urgent || a.title.localeCompare(b.title, 'he');
  });
}

function renderTaskBlock(list, task) {
  list.append(taskRow(task));
  for (const sub of task.subtasks) list.append(subtaskRow(task, sub));
}

function renderFlat(list, tasks) {
  for (const task of sortTasks(tasks)) renderTaskBlock(list, task);
}

function renderGroups(list, tasks, scheduled) {
  const groups = named(groupList()).map(item => ({ item, tasks: tasks.filter(task => groupKey(task) === item.id) }));
  const known = new Set(groups.map(group => group.item.id));
  const loose = tasks.filter(task => !known.has(groupKey(task)));
  if (loose.length) groups.push({ item: { name: view === 'domains' ? 'ללא נושא' : 'ללא קטגוריה' }, tasks: loose });
  for (const group of groups) {
    const sorted = sortTasks(group.tasks);
    if (!sorted.length) continue;
    const section = el('section', '', 'group');
    const heading = el('h2');
    if (view === 'domains' && group.item.color) heading.style.color = group.item.color;
    heading.append(document.createTextNode(group.item.name + ' '));
    heading.append(el('small', '(' + sorted.filter(task => !task.done).length + ')'));
    section.append(heading);
    for (const task of sorted) renderTaskBlock(section, task);
    list.append(section);
  }
}

function render() {
  renderFilters();
  $('sort').textContent = 'מיון: ' + SORT_LABELS[sortMode];
  const list = $('list');
  list.replaceChildren();
  const tasks = visibleTasks();
  const scheduled = tasks.filter(isDueScheduled);
  const upcoming = tasks.filter(isFuture);
  const active = tasks.filter(task => !isFuture(task) && !isDueScheduled(task));
  if (!state.tasks.length) {
    const text = 'אין עדיין משימות. לחץ על "משימה חדשה" כדי להתחיל.';
    list.append(el('p', text, 'empty'));
    return;
  }
  if (!tasks.length) {
    const openLeft = state.tasks.some(task => !task.done && !isFuture(task));
    list.append(el('p', view === 'open' && !openLeft ? 'אין משימות פתוחות.' : 'אין משימות שמתאימות לסינון.', 'empty'));
    return;
  }
  if (scheduled.length) {
    const heading = el('h2');
    heading.append(document.createTextNode('מתוזמנות '));
    heading.append(el('small', '(' + scheduled.length + ')'));
    list.append(heading);
    renderFlat(list, scheduled);
  }
  if (!active.length && !scheduled.length && !upcoming.length) list.append(el('p', 'אין משימות פעילות.', 'empty'));
  else if (active.length && (view === 'combined' || view === 'open')) renderFlat(list, active);
  else if (active.length) renderGroups(list, active);
  if (upcoming.length) {
    const heading = el('h2');
    heading.append(document.createTextNode('בהמשך '));
    heading.append(el('small', '(' + upcoming.length + ')'));
    list.append(heading);
    renderFlat(list, upcoming);
  }
}

function pill(name, color, urgent) {
  const tag = el('span', name, 'pill' + (urgent ? ' urg' : ''));
  if (color && !urgent) {
    tag.style.background = 'color-mix(in srgb, ' + color + ' 22%, white)';
    tag.style.color = color;
  }
  return tag;
}

function taskRow(task) {
  const row = el('div', '', 'row' + (task.done ? ' done' : ''));
  const box = el('input');
  box.type = 'checkbox';
  box.checked = task.done;
  box.setAttribute('aria-label', 'בוצע: ' + task.title);
  box.onchange = () => setTaskDone(task, box.checked);
  const title = el('button', task.title, 't');
  title.type = 'button';
  title.onclick = () => openTask(task);
  const side = el('div', '', 'side');
  const domain = byId(state.domains, task.domainId);
  if (domain) side.append(pill(domain.name, domain.color));
  if (task.urgent) side.append(pill('דחוף', '', true));
  if (task.date) side.append(el('span', formatDate(task.date), 'when-tag'));
  row.append(box, title, side);
  return row;
}

function subtaskRow(task, sub) {
  const row = el('div', '', 'row sub' + (sub.done ? ' done' : ''));
  const box = el('input');
  box.type = 'checkbox';
  box.checked = sub.done;
  box.setAttribute('aria-label', 'בוצע: ' + sub.title);
  box.onchange = () => setSubtaskDone(task, sub, box.checked);
  const title = el('button', sub.title, 't');
  title.type = 'button';
  title.onclick = () => openTask(task);
  row.append(box, title);
  return row;
}

function setTaskDone(task, done) {
  task.done = done;
  for (const sub of task.subtasks) sub.done = done;
  save();
}

function setSubtaskDone(task, sub, done) {
  sub.done = done;
  task.done = task.subtasks.length > 0 && task.subtasks.every(item => item.done);
  save();
}

function fillDraftLabels() {
  const category = byId(state.categories, draft.categoryId);
  const domain = byId(state.domains, draft.domainId);
  $('category-label').textContent = category ? category.name : 'ללא קטגוריה';
  $('domain-label').textContent = domain ? domain.name : 'ללא נושא';
  const names = draft.tagIds.map(id => byId(state.tags, id)).filter(Boolean).map(tag => tag.name);
  $('tags-label').textContent = names.length ? names.join(', ') : 'ללא תגיות';
}

function renderDraftSubtasks() {
  const list = $('subtasks');
  list.replaceChildren();
  if (!draft.subtasks.length) list.append(el('p', 'אין משימות משנה.', 'empty'));
  for (const sub of draft.subtasks) {
    const row = el('div', '', 'sub-edit');
    const box = el('input');
    box.type = 'checkbox';
    box.checked = sub.done;
    box.onchange = () => { sub.done = box.checked; };
    const remove = el('button', 'מחיקה');
    remove.type = 'button';
    remove.onclick = () => {
      draft.subtasks = draft.subtasks.filter(item => item !== sub);
      renderDraftSubtasks();
    };
    row.append(box, el('span', sub.title, 'name'), remove);
    list.append(row);
  }
}

function openTask(task) {
  editing = task;
  draft = task
    ? { title: task.title, categoryId: task.categoryId, domainId: task.domainId, tagIds: task.tagIds.slice(), urgent: task.urgent, date: task.date || '', subtasks: task.subtasks.map(sub => ({ ...sub })) }
    : emptyDraft();
  $('task-title').textContent = task ? 'עריכת משימה' : 'משימה חדשה';
  $('title').value = draft.title;
  $('due').value = draft.date;
  $('urgent').checked = draft.urgent;
  $('subtask-title').value = '';
  $('del').hidden = !task;
  fillDraftLabels();
  renderDraftSubtasks();
  $('task-dlg').returnValue = '';
  $('task-dlg').showModal();
  $('title').focus();
}

function addDraftSubtask() {
  const title = $('subtask-title').value.trim();
  if (!title) return;
  draft.subtasks.push({ id: uid(), title, done: false });
  $('subtask-title').value = '';
  renderDraftSubtasks();
  $('subtask-title').focus();
}

function openPick(kind, mode) {
  pick = { kind, mode, selected: mode === 'filter' ? filters[kind].slice() : kind === 'tags' ? draft.tagIds.slice() : [] };
  const titles = {
    categories: mode === 'filter' ? 'סינון לפי קטגוריה' : 'בחירת קטגוריה',
    domains: mode === 'filter' ? 'סינון לפי נושא' : 'בחירת תחום',
    tags: mode === 'filter' ? 'סינון לפי תגיות' : 'בחירת תגיות'
  };
  $('pick-title').textContent = titles[kind];
  $('pick-search').hidden = kind !== 'tags';
  $('pick-search').value = '';
  $('pick-clear').hidden = mode !== 'filter';
  $('pick-manage').hidden = kind === 'tags' || !(mode === 'filter' || !state[kind].length);
  $('pick-create').hidden = true;
  renderPick();
  $('pick-dlg').showModal();
  if (kind === 'tags') $('pick-search').focus();
}

function currentPickItems() {
  const query = $('pick-search').value.trim();
  const items = named(state[pick.kind]);
  if (pick.kind !== 'tags' || !query) return items;
  return items.filter(item => item.name.includes(query));
}

function renderPick() {
  const list = $('pick-list');
  const items = currentPickItems();
  list.replaceChildren();
  const query = $('pick-search').value.trim();
  const exact = pick.kind === 'tags' && query && state.tags.some(tag => tag.name === query);
  $('pick-create').hidden = !(pick.kind === 'tags' && query && !exact);
  $('pick-create').textContent = 'הוספת התגית "' + query + '"';
  $('pick-empty').hidden = items.length > 0 || (pick.mode === 'assign' && pick.kind !== 'tags');
  $('pick-empty').textContent = pick.kind === 'tags'
    ? (state.tags.length ? 'לא נמצאו תגיות לחיפוש הזה.' : 'אין עדיין תגיות. אפשר להוסיף תגית חדשה.')
    : 'אין פריטים. אפשר להוסיף אותם בניהול.';
  const multi = pick.kind === 'tags' || pick.mode === 'filter';
  if (pick.mode === 'assign' && pick.kind !== 'tags') {
    const none = el('button', '', 'option');
    none.type = 'button';
    const selected = !(pick.kind === 'categories' ? draft.categoryId : draft.domainId);
    none.setAttribute('aria-pressed', selected ? 'true' : 'false');
    none.append(el('span', pick.kind === 'categories' ? 'ללא קטגוריה' : 'ללא נושא', 'name'));
    if (selected) none.append(el('span', '✓'));
    none.onclick = () => choosePick('');
    list.append(none);
  }
  for (const item of items) {
    const selected = multi
      ? pick.selected.includes(item.id)
      : (pick.kind === 'categories' ? draft.categoryId : draft.domainId) === item.id;
    const button = el('button', '', 'option');
    button.type = 'button';
    button.setAttribute('aria-pressed', selected ? 'true' : 'false');
    if (item.color) {
      const dot = el('span', '', 'dot');
      dot.style.background = item.color;
      button.append(dot);
    }
    button.append(el('span', item.name, 'name'));
    if (selected) button.append(el('span', '✓'));
    button.onclick = () => choosePick(item.id);
    list.append(button);
  }
}

function choosePick(id) {
  const multi = pick.kind === 'tags' || pick.mode === 'filter';
  if (!multi) {
    if (pick.kind === 'categories') draft.categoryId = id;
    else draft.domainId = id;
    fillDraftLabels();
    $('pick-dlg').close();
    return;
  }
  pick.selected = pick.selected.includes(id) ? pick.selected.filter(value => value !== id) : pick.selected.concat(id);
  if (pick.mode === 'filter') filters[pick.kind] = pick.selected.slice();
  else draft.tagIds = pick.selected.slice();
  if (pick.mode === 'assign') fillDraftLabels();
  renderPick();
  if (pick.mode === 'filter') render();
}

function closePick() {
  if (pick && pick.mode === 'filter') {
    filters[pick.kind] = pick.selected.slice();
    render();
  }
  if (pick && pick.mode === 'assign' && pick.kind === 'tags') {
    draft.tagIds = pick.selected.slice();
    fillDraftLabels();
  }
  $('pick-dlg').close();
}

function openManage(kind) {
  manageKind = kind;
  manageEditId = null;
  manageColor = COLORS[state[kind].length % COLORS.length];
  $('manage-title').textContent = kind === 'categories' ? 'ניהול קטגוריות' : kind === 'domains' ? 'ניהול נושאים' : 'ניהול תגיות';
  $('manage-colors').hidden = kind === 'tags';
  $('manage-name').value = '';
  $('manage-save').textContent = 'הוספה';
  $('manage-cancel-edit').hidden = true;
  renderManage();
  $('manage-dlg').showModal();
  $('manage-name').focus();
}

function renderManage() {
  const list = $('manage-list');
  list.replaceChildren();
  const items = named(state[manageKind]);
  if (!items.length) list.append(el('p', 'עדיין אין פריטים.', 'empty'));
  for (const item of items) {
    const row = el('div', '', 'manage-item');
    const edit = el('button', 'עריכה');
    edit.type = 'button';
    edit.onclick = () => startEdit(item);
    const remove = el('button', 'מחיקה');
    remove.type = 'button';
    remove.onclick = () => removeManaged(item);
    if (item.color) {
      const dot = el('span', '', 'dot');
      dot.style.background = item.color;
      row.append(dot);
    }
    row.append(el('span', item.name, 'name'), edit, remove);
    list.append(row);
  }
  const colors = $('manage-colors');
  colors.replaceChildren();
  for (const color of COLORS) {
    const swatch = el('button', '', 'swatch');
    swatch.type = 'button';
    swatch.style.background = color;
    swatch.setAttribute('aria-label', 'צבע ' + color);
    swatch.setAttribute('aria-pressed', color === manageColor ? 'true' : 'false');
    swatch.onclick = () => { manageColor = color; renderManage(); };
    colors.append(swatch);
  }
}

function startEdit(item) {
  manageEditId = item.id;
  manageColor = item.color || COLORS[0];
  $('manage-name').value = item.name;
  $('manage-save').textContent = 'שמירת שינוי';
  $('manage-cancel-edit').hidden = false;
  renderManage();
  $('manage-name').focus();
}

function usedBy(kind, id) {
  const key = kind === 'categories' ? 'categoryId' : 'domainId';
  return state.tasks.some(task => task[key] === id);
}

function removeManaged(item) {
  const label = manageKind === 'categories' ? 'הקטגוריה' : manageKind === 'domains' ? 'הנושא' : 'התגית';
  if (manageKind !== 'tags' && usedBy(manageKind, item.id)) {
    alert('אי אפשר למחוק את ' + label + ' "' + item.name + '" כי יש משימות שמשויכות ' + (manageKind === 'categories' ? 'אליה' : 'אליו') + '.');
    return;
  }
  if (!confirm('למחוק את ' + label + ' "' + item.name + '"?')) return;
  state[manageKind] = state[manageKind].filter(entry => entry.id !== item.id);
  filters[manageKind] = filters[manageKind].filter(id => id !== item.id);
  if (manageKind === 'tags') {
    for (const task of state.tasks) task.tagIds = task.tagIds.filter(id => id !== item.id);
  }
  if (manageEditId === item.id) cancelEdit();
  save();
  renderManage();
}

function cancelEdit() {
  manageEditId = null;
  $('manage-name').value = '';
  $('manage-save').textContent = 'הוספה';
  $('manage-cancel-edit').hidden = true;
  manageColor = COLORS[state[manageKind].length % COLORS.length];
  renderManage();
}

$('task-form').onsubmit = event => {
  const action = event.submitter && event.submitter.value;
  if (action === 'cancel') return;
  if (action === 'delete') {
    if (!confirm('למחוק את המשימה?')) event.preventDefault();
    return;
  }
  draft.title = $('title').value.trim();
  draft.urgent = $('urgent').checked;
  draft.date = normalizeDate($('due').value);
  if (!draft.title) {
    event.preventDefault();
    alert('צריך למלא משימה.');
  }
};

$('task-dlg').onclose = () => {
  const action = $('task-dlg').returnValue;
  if (action === 'delete' && editing) {
    state.tasks = state.tasks.filter(task => task !== editing);
    save();
  } else if (action === 'save') {
    const data = {
      title: draft.title,
      categoryId: draft.categoryId,
      domainId: draft.domainId,
      tagIds: draft.tagIds.slice(),
      urgent: draft.urgent,
      date: draft.date,
      subtasks: draft.subtasks.map(sub => ({ id: sub.id, title: sub.title, done: !!sub.done }))
    };
    if (data.subtasks.length) data.done = data.subtasks.every(sub => sub.done);
    if (editing) Object.assign(editing, data);
    else state.tasks.push({ id: uid(), done: false, ...data });
    filters = { categories: [], domains: [], tags: [] };
    save();
  }
  editing = null;
};

$('pick-search').oninput = () => { if (pick) renderPick(); };
$('pick-done').onclick = closePick;
$('pick-clear').onclick = () => {
  if (!pick) return;
  pick.selected = [];
  if (pick.mode === 'filter') filters[pick.kind] = [];
  renderPick();
  render();
};
$('pick-manage').onclick = () => {
  const kind = pick.kind;
  pick.returnToFilter = pick.mode === 'filter';
  pick.returnToAssign = pick.mode === 'assign';
  $('pick-dlg').close();
  openManage(kind);
};
$('pick-create').onclick = () => {
  const name = $('pick-search').value.trim();
  if (!name) return;
  const tag = ensureNamed(state.tags, name);
  pick.selected = pick.selected.includes(tag.id) ? pick.selected : pick.selected.concat(tag.id);
  if (pick.mode === 'filter') filters.tags = pick.selected.slice();
  else draft.tagIds = pick.selected.slice();
  $('pick-search').value = '';
  save();
  if (pick.mode === 'assign') fillDraftLabels();
  renderPick();
};
$('pick-dlg').addEventListener('close', () => {
  if (pick && pick.mode === 'assign') fillDraftLabels();
  if (!(pick && (pick.returnToFilter || pick.returnToAssign))) pick = null;
});

$('manage-form').onsubmit = event => {
  event.preventDefault();
  const name = $('manage-name').value.trim();
  if (!name) return;
  const duplicate = state[manageKind].find(item => item.name === name && item.id !== manageEditId);
  if (duplicate) {
    alert('השם הזה כבר קיים.');
    return;
  }
  if (manageEditId) {
    const item = byId(state[manageKind], manageEditId);
    if (item) {
      item.name = name;
      if (manageKind !== 'tags') item.color = manageColor;
    }
  } else if (manageKind === 'tags') {
    state.tags.push({ id: uid(), name });
  } else {
    state[manageKind].push({ id: uid(), name, color: manageColor });
  }
  save();
  cancelEdit();
};
$('manage-cancel-edit').onclick = cancelEdit;
$('manage-close').onclick = () => $('manage-dlg').close();
$('manage-dlg').addEventListener('close', () => {
  render();
  if (pick && pick.returnToFilter) {
    pick.returnToFilter = false;
    openPick(pick.kind, 'filter');
  } else if (pick && pick.returnToAssign) {
    const kind = pick.kind;
    pick.returnToAssign = false;
    openPick(kind, 'assign');
    fillDraftLabels();
  } else if (settingsOpen) {
    $('settings-dlg').showModal();
  }
});

function openSettingsManage(kind) {
  settingsOpen = true;
  $('settings-dlg').close();
  openManage(kind);
}
$('settings').onclick = () => $('settings-dlg').showModal();
$('settings-close').onclick = () => { settingsOpen = false; $('settings-dlg').close(); };
$('settings-categories').onclick = () => openSettingsManage('categories');
$('settings-domains').onclick = () => openSettingsManage('domains');
$('settings-tags').onclick = () => openSettingsManage('tags');
$('settings-dlg').addEventListener('click', event => {
  if (event.target === $('settings-dlg')) {
    settingsOpen = false;
    $('settings-dlg').close();
  }
});

$('add').onclick = () => openTask(null);
$('subtask-add').onclick = addDraftSubtask;
$('subtask-title').onkeydown = event => {
  if (event.key === 'Enter') {
    event.preventDefault();
    addDraftSubtask();
  }
};
$('pick-category').onclick = () => openPick('categories', 'assign');
$('pick-domain').onclick = () => openPick('domains', 'assign');
$('pick-tags').onclick = () => openPick('tags', 'assign');
$('view-combined').onclick = () => { view = 'combined'; render(); };
$('view-open').onclick = () => { view = 'open'; render(); };
$('sort').onclick = () => $('sort-dlg').showModal();
$('sort-close').onclick = () => $('sort-dlg').close();
for (const button of document.querySelectorAll('#sort-dlg [data-sort]')) {
  button.onclick = () => {
    sortMode = button.dataset.sort;
    $('sort-dlg').close();
    render();
  };
}
$('view-categories').onclick = () => { view = 'categories'; render(); openPick('categories', 'filter'); };
$('view-domains').onclick = () => { view = 'domains'; render(); openPick('domains', 'filter'); };
$('view-tags').onclick = () => openPick('tags', 'filter');
$('voice').onclick = () => alert('הודעה קולית עדיין לא זמינה.');
$('whatsapp').onclick = () => alert('ייבוא מוואטסאפ עדיין לא זמין.');
$('clear').onclick = () => {
  if (db && confirm('למחוק את כל המשימות שבוצעו?')) {
    state.tasks = state.tasks.filter(task => !task.done);
    save();
    $('settings-dlg').close();
  }
};

$('export').onclick = () => {
  const link = el('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify(state)], { type: 'application/json' }));
  link.download = 'tasks-backup-' + new Date().toISOString().slice(0, 10) + '.json';
  link.click();
};
$('import').onclick = () => $('file').click();
$('file').onchange = async () => {
  try {
    const data = JSON.parse(await $('file').files[0].text());
    const next = normalizeState(data);
    const legacy = Array.isArray(data) && data.every(task => task && typeof task.title === 'string');
    const modern = data && typeof data === 'object' && Array.isArray(data.tasks);
    if (!legacy && !modern) throw new Error();
    if (db && confirm('להחליף את כל המשימות וההגדרות בתוכן הגיבוי?')) {
      state = next;
      filters = { categories: [], domains: [], tags: [] };
      save();
      $('settings-dlg').close();
    }
  } catch {
    alert('הקובץ אינו גיבוי תקין.');
  }
  $('file').value = '';
};

$('date').textContent = new Intl.DateTimeFormat('he-IL', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date());

(async () => {
  try {
    const request = indexedDB.open('matriza', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('kv');
    db = await req(request);
    const saved = await req(store('readonly').get('state'));
    if (!saved || (saved.version || 0) < STATE_VERSION) {
      state = emptyState();
      save();
    } else {
      state = normalizeState(saved);
      render();
    }
    $('add').disabled = false;
  } catch {
    db = null;
    $('list').textContent = 'לא ניתן לקרוא את המשימות. סגור את האפליקציה ופתח שוב.';
  }
  navigator.storage?.persist?.();
})();

navigator.serviceWorker?.register('sw.js');

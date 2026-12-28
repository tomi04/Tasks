const $ = id => document.getElementById(id);
const COLORS = ['#3F5F75', '#2F6F4E', '#8A5A2B', '#7A3E6D', '#A3342B', '#2C6E8A', '#5C6B3A', '#6D4C41'];
const DEFAULTS = {
  categories: [['עבודה', '#3F5F75'], ['בית', '#2F6F4E'], ['פרויקטים אישיים', '#7A3E6D']],
  domains: [['שיחות טלפון', '#2C6E8A'], ['קניות', '#8A5A2B'], ['מעקב', '#5C6B3A']]
};

let state = emptyState();
let filters = { categories: [], domains: [], tags: [] };
let draft = emptyDraft();
let editing = null;
let db = null;
let pick = null;
let manageKind = 'categories';
let manageEditId = null;
let manageColor = COLORS[0];

const req = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const store = mode => db.transaction('kv', mode).objectStore('kv');

function emptyState() {
  return { version: 2, tasks: [], categories: [], domains: [], tags: [] };
}

function emptyDraft() {
  return { title: '', categoryId: '', domainId: '', tagIds: [], urgent: false };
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

function seed(kind) {
  return DEFAULTS[kind].map(([name, color]) => ({ id: uid(), name, color }));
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

function migrateTasks(tasks, categories, domains, tags) {
  return (Array.isArray(tasks) ? tasks : []).flatMap(task => {
    if (!task || typeof task.title !== 'string') return [];
    const category = byId(categories, task.categoryId) || ensureNamed(categories, task.topic || task.category, COLORS[categories.length % COLORS.length]);
    const domain = byId(domains, task.domainId) || ensureNamed(domains, task.type || task.domain, COLORS[domains.length % COLORS.length]);
    if (!category || !domain) return [];
    const tagIds = Array.isArray(task.tagIds)
      ? task.tagIds.filter(id => byId(tags, id))
      : (Array.isArray(task.tags) ? task.tags.map(name => ensureNamed(tags, name)).filter(Boolean).map(tag => tag.id) : []);
    return [{
      id: task.id || uid(),
      title: task.title.trim(),
      categoryId: category.id,
      domainId: domain.id,
      tagIds: [...new Set(tagIds)],
      urgent: !!task.urgent,
      done: !!task.done
    }];
  }).filter(task => task.title);
}

function normalizeState(raw, seedIfEmpty) {
  const next = emptyState();
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : { tasks: raw };
  next.categories = (Array.isArray(source.categories) ? source.categories : []).map(item => normalizeItem(item, true)).filter(Boolean);
  next.domains = (Array.isArray(source.domains) ? source.domains : []).map(item => normalizeItem(item, true)).filter(Boolean);
  next.tags = (Array.isArray(source.tags) ? source.tags : []).map(item => normalizeItem(item, false)).filter(Boolean);
  next.tasks = migrateTasks(source.tasks, next.categories, next.domains, next.tags);
  if (seedIfEmpty && !next.categories.length) next.categories = seed('categories');
  if (seedIfEmpty && !next.domains.length) next.domains = seed('domains');
  return next;
}

function save() {
  const tx = db.transaction('kv', 'readwrite');
  tx.objectStore('kv').put(state, 'state');
  tx.objectStore('kv').put(state.tasks, 'tasks');
  tx.onabort = () => alert('השמירה נכשלה. כדאי לשמור גיבוי ולפנות מקום בטלפון.');
  render();
}

function visibleTasks() {
  return state.tasks.filter(task => {
    if (filters.categories.length && !filters.categories.includes(task.categoryId)) return false;
    if (filters.domains.length && !filters.domains.includes(task.domainId)) return false;
    if (filters.tags.length && !filters.tags.every(id => task.tagIds.includes(id))) return false;
    return true;
  });
}

function renderFilters() {
  const buttons = [
    ['filter-category', filters.categories.length, 'קטגוריה'],
    ['filter-domain', filters.domains.length, 'תחום'],
    ['filter-tags', filters.tags.length, 'תגיות']
  ];
  for (const [id, count, label] of buttons) {
    const button = $(id);
    button.setAttribute('aria-pressed', count ? 'true' : 'false');
    button.textContent = count ? label + ' · ' + count : label;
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

function render() {
  renderFilters();
  const list = $('list');
  list.replaceChildren();
  const tasks = visibleTasks();
  if (!state.tasks.length) {
    list.append(el('p', 'אין עדיין משימות. לחץ על "משימה חדשה" כדי להתחיל.', 'empty'));
    return;
  }
  if (!tasks.length) {
    list.append(el('p', 'אין משימות שמתאימות לסינון.', 'empty'));
    return;
  }
  for (const category of named(state.categories)) {
    const group = tasks.filter(task => task.categoryId === category.id)
      .sort((a, b) => a.done - b.done || b.urgent - a.urgent || a.title.localeCompare(b.title, 'he'));
    if (!group.length) continue;
    const heading = el('h2');
    const dot = el('span', '', 'dot');
    dot.style.background = category.color;
    heading.append(dot, document.createTextNode(' ' + category.name + ' '));
    heading.append(el('small', '(' + group.filter(task => !task.done).length + ')'));
    list.append(heading);
    for (const task of group) list.append(taskRow(task));
  }
}

function taskRow(task) {
  const row = el('div', '', 'row' + (task.done ? ' done' : ''));
  const box = el('input');
  box.type = 'checkbox';
  box.checked = task.done;
  box.setAttribute('aria-label', 'בוצע: ' + task.title);
  box.onchange = () => { task.done = box.checked; save(); };
  const body = el('div', '', 'body');
  const title = el('button', task.title, 't');
  title.type = 'button';
  title.onclick = () => openTask(task);
  const meta = el('div', '', 'meta');
  const domain = byId(state.domains, task.domainId);
  if (domain) meta.append(colorTag(domain.name, domain.color));
  if (task.urgent) meta.append(el('span', 'דחוף', 'tag urg'));
  for (const id of task.tagIds) {
    const tag = byId(state.tags, id);
    if (tag) meta.append(el('span', tag.name, 'tag'));
  }
  body.append(title, meta);
  row.append(box, body);
  return row;
}

function colorTag(name, color) {
  const tag = el('span', '', 'tag');
  const dot = el('span', '', 'dot');
  dot.style.background = color;
  tag.append(dot, document.createTextNode(name));
  return tag;
}

function fillDraftLabels() {
  const category = byId(state.categories, draft.categoryId);
  const domain = byId(state.domains, draft.domainId);
  $('category-label').textContent = category ? category.name : 'בחירת קטגוריה';
  $('domain-label').textContent = domain ? domain.name : 'בחירת תחום';
  const names = draft.tagIds.map(id => byId(state.tags, id)).filter(Boolean).map(tag => tag.name);
  $('tags-label').textContent = names.length ? names.join(', ') : 'בחירת תגיות';
}

function openTask(task) {
  editing = task;
  draft = task
    ? { title: task.title, categoryId: task.categoryId, domainId: task.domainId, tagIds: task.tagIds.slice(), urgent: task.urgent }
    : emptyDraft();
  $('task-title').textContent = task ? 'עריכת משימה' : 'משימה חדשה';
  $('title').value = draft.title;
  $('urgent').checked = draft.urgent;
  $('del').hidden = !task;
  fillDraftLabels();
  $('task-dlg').returnValue = '';
  $('task-dlg').showModal();
  $('title').focus();
}

function openPick(kind, mode) {
  pick = { kind, mode, selected: mode === 'filter' ? filters[kind].slice() : kind === 'tags' ? draft.tagIds.slice() : [] };
  const titles = {
    categories: mode === 'filter' ? 'סינון לפי קטגוריה' : 'בחירת קטגוריה',
    domains: mode === 'filter' ? 'סינון לפי תחום' : 'בחירת תחום',
    tags: mode === 'filter' ? 'סינון לפי תגיות' : 'בחירת תגיות'
  };
  $('pick-title').textContent = titles[kind];
  $('pick-search').hidden = kind !== 'tags';
  $('pick-search').value = '';
  $('pick-clear').hidden = mode !== 'filter';
  $('pick-manage').hidden = !(mode === 'filter' && kind !== 'tags');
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
  $('pick-empty').hidden = items.length > 0;
  $('pick-empty').textContent = pick.kind === 'tags'
    ? (state.tags.length ? 'לא נמצאו תגיות לחיפוש הזה.' : 'אין עדיין תגיות. אפשר להוסיף תגית חדשה.')
    : 'אין פריטים. אפשר להוסיף אותם בניהול.';
  const multi = pick.kind === 'tags' || pick.mode === 'filter';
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
  $('manage-title').textContent = kind === 'categories' ? 'ניהול קטגוריות' : 'ניהול תחומים';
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
    const dot = el('span', '', 'dot');
    dot.style.background = item.color;
    const edit = el('button', 'עריכה');
    edit.type = 'button';
    edit.onclick = () => startEdit(item);
    const remove = el('button', 'מחיקה');
    remove.type = 'button';
    remove.onclick = () => removeManaged(item);
    row.append(dot, el('span', item.name, 'name'), edit, remove);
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
  manageColor = item.color;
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
  const label = manageKind === 'categories' ? 'הקטגוריה' : 'התחום';
  if (usedBy(manageKind, item.id)) {
    alert('אי אפשר למחוק את ' + label + ' "' + item.name + '" כי יש משימות שמשויכות ' + (manageKind === 'categories' ? 'אליה' : 'אליו') + '.');
    return;
  }
  if (!confirm('למחוק את ' + label + ' "' + item.name + '"?')) return;
  state[manageKind] = state[manageKind].filter(entry => entry.id !== item.id);
  filters[manageKind] = filters[manageKind].filter(id => id !== item.id);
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
  if (!draft.title || !draft.categoryId || !draft.domainId) {
    event.preventDefault();
    alert('צריך למלא משימה, קטגוריה ותחום.');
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
      urgent: draft.urgent
    };
    if (editing) Object.assign(editing, data);
    else state.tasks.push({ id: uid(), done: false, ...data });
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
  pick.returnToFilter = true;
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
  if (!(pick && pick.returnToFilter)) pick = null;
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
    if (item) { item.name = name; item.color = manageColor; }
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
  }
});

$('add').onclick = () => openTask(null);
$('pick-category').onclick = () => openPick('categories', 'assign');
$('pick-domain').onclick = () => openPick('domains', 'assign');
$('pick-tags').onclick = () => openPick('tags', 'assign');
$('filter-category').onclick = () => openPick('categories', 'filter');
$('filter-domain').onclick = () => openPick('domains', 'filter');
$('filter-tags').onclick = () => openPick('tags', 'filter');
$('clear').onclick = () => {
  if (db && confirm('למחוק את כל המשימות שבוצעו?')) {
    state.tasks = state.tasks.filter(task => !task.done);
    save();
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
    const next = normalizeState(data, true);
    const legacy = Array.isArray(data) && data.every(task => task && typeof task.title === 'string');
    const modern = data && typeof data === 'object' && Array.isArray(data.tasks);
    if (!legacy && !modern) throw new Error();
    if (db && confirm('להחליף את כל המשימות וההגדרות בתוכן הגיבוי?')) {
      state = next;
      filters = { categories: [], domains: [], tags: [] };
      save();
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
    const legacy = saved ? null : await req(store('readonly').get('tasks'));
    state = normalizeState(saved || legacy || emptyState(), !saved);
    if (!saved) save();
    else render();
    $('add').disabled = false;
  } catch {
    db = null;
    $('list').textContent = 'לא ניתן לקרוא את המשימות. סגור את האפליקציה ופתח שוב.';
  }
  navigator.storage?.persist?.();
})();

navigator.serviceWorker?.register('sw.js');

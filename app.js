const $ = id => document.getElementById(id);
let tasks = [], view = 'both', editing = null, db;

const req = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const store = mode => db.transaction('kv', mode).objectStore('kv');

function save() {
  const tx = db.transaction('kv', 'readwrite');
  tx.objectStore('kv').put(tasks, 'tasks');
  tx.onabort = () => alert('השמירה נכשלה. כדאי לשמור גיבוי ולפנות מקום בטלפון.');
  render();
}

function el(tag, text, cls) {
  const e = document.createElement(tag);
  if (text) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}

function render() {
  document.querySelectorAll('nav button').forEach(b => b.setAttribute('aria-pressed', b.dataset.v === view));
  const key = view === 'type' ? 'type' : 'topic';
  const list = $('list');
  list.replaceChildren();
  if (!tasks.length) list.append(el('p', 'אין עדיין משימות. לחץ על "משימה חדשה" כדי להתחיל.'));
  for (const name of new Set(tasks.map(t => t[key]))) {
    const group = tasks.filter(t => t[key] === name).sort((a, b) => a.done - b.done || b.urgent - a.urgent);
    const h = el('h2', name + ' ');
    h.append(el('small', '(' + group.filter(t => !t.done).length + ')'));
    list.append(h);
    for (const t of group) {
      const row = el('div', '', 'row' + (t.done ? ' done' : ''));
      const box = el('input');
      box.type = 'checkbox';
      box.checked = t.done;
      box.setAttribute('aria-label', 'בוצע: ' + t.title);
      box.onchange = () => { t.done = box.checked; save(); };
      const title = el('button', t.title, 't');
      title.onclick = () => open(t);
      row.append(box, title);
      if (t.urgent) row.append(el('span', 'דחוף', 'tag urg'));
      if (view === 'both') row.append(el('span', t.type, 'tag'));
      list.append(row);
    }
  }
}

function open(t) {
  editing = t;
  $('title').value = t ? t.title : '';
  $('topic').value = t ? t.topic : '';
  $('type').value = t ? t.type : '';
  $('urgent').checked = !!(t && t.urgent);
  $('del').hidden = !t;
  for (const [id, key, base] of [['topics', 'topic', ['עבודה', 'בית', 'פרויקטים אישיים']], ['types', 'type', ['שיחות טלפון', 'קניות', 'מעקב']]]) {
    $(id).replaceChildren(...[...new Set([...base, ...tasks.map(x => x[key])])].map(v => new Option(v)));
  }
  $('dlg').returnValue = '';
  $('dlg').showModal();
}

$('dlg').onclose = () => {
  const action = $('dlg').returnValue;
  if (action === 'delete' && confirm('למחוק את המשימה?')) tasks = tasks.filter(x => x !== editing);
  else if (action === 'save') {
    const data = { title: $('title').value.trim(), topic: $('topic').value.trim(), type: $('type').value.trim(), urgent: $('urgent').checked };
    if (!data.title || !data.topic || !data.type) return;
    if (editing) Object.assign(editing, data);
    else tasks.push({ id: Date.now(), done: false, ...data });
  } else return;
  save();
};

document.querySelectorAll('nav button').forEach(b => b.onclick = () => { view = b.dataset.v; if (db) render(); });
$('add').onclick = () => open(null);
$('clear').onclick = () => { if (db && confirm('למחוק את כל המשימות שבוצעו?')) { tasks = tasks.filter(t => !t.done); save(); } };

$('export').onclick = () => {
  const a = el('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(tasks)], { type: 'application/json' }));
  a.download = 'matriza-backup-' + new Date().toISOString().slice(0, 10) + '.json';
  a.click();
};
$('import').onclick = () => $('file').click();
$('file').onchange = async () => {
  try {
    const data = JSON.parse(await $('file').files[0].text());
    const ok = Array.isArray(data) && data.every(t => t && ['title', 'topic', 'type'].every(k => typeof t[k] === 'string'));
    if (!ok) throw new Error();
    if (db && confirm('להחליף את כל המשימות בתוכן הגיבוי?')) { tasks = data; save(); }
  } catch { alert('הקובץ אינו גיבוי תקין.'); }
  $('file').value = '';
};

$('date').textContent = new Intl.DateTimeFormat('he-IL', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date());

(async () => {
  try {
    const r = indexedDB.open('matriza', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    const opened = await req(r);
    db = opened;
    tasks = (await req(store('readonly').get('tasks'))) || [];
    $('add').disabled = false;
    render();
  } catch {
    db = null;
    $('list').textContent = 'לא ניתן לקרוא את המשימות. סגור את האפליקציה ופתח שוב.';
  }
  navigator.storage?.persist?.();
})();

navigator.serviceWorker?.register('sw.js');

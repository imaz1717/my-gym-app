/* GymCoach UI */
(function () {
  'use strict';
  const E = window.Engine, AI = window.AI;
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = n => Math.round(n || 0).toLocaleString('en-IN');
  const today = () => E.dateKey(new Date());
  const STORE = 'gymcoach.v1';

  // ---------------- storage ----------------
  let DB;
  function load() {
    try { DB = JSON.parse(localStorage.getItem(STORE)) || null; } catch (e) { DB = null; }
    if (!DB) DB = { v: 1, profile: null, settings: { provider: 'gemini', key: '', model: '' }, days: {}, state: { rotation: 0 }, exLog: {}, recentFoods: [], chat: [] };
    DB.state = DB.state || { rotation: 0 }; DB.exLog = DB.exLog || {}; DB.recentFoods = DB.recentFoods || []; DB.chat = DB.chat || [];
  }
  function save() {
    try { localStorage.setItem(STORE, JSON.stringify(DB)); }
    catch (e) { pruneThumbs(7); try { localStorage.setItem(STORE, JSON.stringify(DB)); } catch (e2) { toast('Storage full: export a backup and clear old photos'); } }
  }
  function pruneThumbs(keepDays) {
    const cutoff = E.addDays(today(), -keepDays);
    Object.keys(DB.days).forEach(k => { if (k < cutoff) (DB.days[k].meals || []).forEach(m => delete m.thumb); });
  }

  // ---------------- steps (native) ----------------
  let STEPS = { available: false, granted: false, days: {} };
  function refreshSteps() {
    if (!AI.hasNative() || !window.Native.getSteps) return;
    try { STEPS = JSON.parse(window.Native.getSteps()); } catch (e) { }
  }

  // ---------------- day model ----------------
  function ensureDay(key) {
    let d = DB.days[key];
    if (!d) d = DB.days[key] = { meals: [], water: 0 };
    if (!d.targets) {
      const prevKey = E.addDays(key, -1);
      const prev = DB.days[prevKey];
      const r = E.adaptedTargets(DB.profile, prev, prev ? stepsForDay(prevKey) : undefined);
      d.targets = r.targets; d.reasons = r.reasons;
      if (DB.profile.calNote && key === today()) { d.reasons.push(DB.profile.calNote); DB.profile.calNote = null; }
    }
    if (!d.workout && key <= today()) planWorkout(key);
    // snapshot steps so history survives reinstall
    if (STEPS.days[key] != null) d.stepsNative = STEPS.days[key];
    return d;
  }
  function pastDays(key, n) {
    const out = [];
    for (let i = n; i >= 1; i--) { const k = E.addDays(key, -i); if (DB.days[k]) out.push({ date: k, workout: DB.days[k].workout }); }
    return out;
  }
  function planWorkout(key) {
    const d = DB.days[key];
    const r = E.planDay(DB.profile, key, pastDays(key, 10), DB.state);
    d.workout = r.session; d.workout.advances = !!r.advances;
  }
  function stepsForDay(key) { const d = DB.days[key] || {}; return (STEPS.days[key] != null ? STEPS.days[key] : (d.stepsNative || 0)) + (d.stepsManual || 0); }

  function recomputeToday() {
    const k = today(); const d = DB.days[k]; if (!d) return;
    const prevKey = E.addDays(k, -1), prev = DB.days[prevKey];
    const r = E.adaptedTargets(DB.profile, prev, prev ? stepsForDay(prevKey) : undefined);
    d.targets = r.targets; d.reasons = r.reasons;
  }

  // ---------------- UI state ----------------
  let TAB = 'today', VIEW = today();
  const app = () => $('#view');

  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 2600);
  }
  function busy(on, msg) { const b = $('#busy'); b.querySelector('span').textContent = msg || 'Working…'; b.classList.toggle('show', !!on); }

  function sheet(html, onMount) {
    const s = $('#sheet');
    s.innerHTML = `<div class="sheet-bg" data-act="closeSheet"></div><div class="sheet-body"><div class="grab"></div>${html}</div>`;
    s.classList.add('show');
    if (onMount) onMount(s);
  }
  function closeSheet() { $('#sheet').classList.remove('show'); $('#sheet').innerHTML = ''; }
  window.appBack = function () {
    if ($('#sheet').classList.contains('show')) { closeSheet(); return true; }
    if (TAB !== 'today') { go('today'); return true; }
    return false;
  };

  function go(tab) { TAB = tab; render(); window.scrollTo(0, 0); }

  function dayNav() {
    const isToday = VIEW === today();
    const d = new Date(VIEW + 'T12:00:00');
    const label = isToday ? 'Today' : VIEW === E.addDays(today(), -1) ? 'Yesterday' : d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
    return `<div class="daynav"><button class="icon" data-act="day" data-n="-1">‹</button><div><b>${label}</b><small>${d.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}</small></div><button class="icon" data-act="day" data-n="1" ${isToday ? 'disabled' : ''}>›</button></div>`;
  }

  function ring(val, max, size, stroke, color, inner) {
    const r = (size - stroke) / 2, c = 2 * Math.PI * r, f = Math.min(1, max ? val / max : 0);
    const over = max && val > max * 1.05;
    return `<svg class="ring" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" stroke="var(--line)" stroke-width="${stroke}" fill="none"/><circle cx="${size / 2}" cy="${size / 2}" r="${r}" stroke="${over ? 'var(--bad)' : color}" stroke-width="${stroke}" fill="none" stroke-linecap="round" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - f)}" transform="rotate(-90 ${size / 2} ${size / 2})"/></svg><div class="ring-in">${inner || ''}</div>`;
  }
  function bar(label, val, max, unit, color, limit) {
    const f = Math.min(100, max ? val / max * 100 : 0);
    const over = limit ? val > max : val > max * 1.15;
    return `<div class="bar"><div class="bar-top"><span>${label}</span><span><b>${fmt(val)}</b> / ${fmt(max)} ${unit}${limit ? ' max' : ''}</span></div><div class="track"><div class="fill" style="width:${f}%;background:${over ? 'var(--bad)' : color}"></div></div></div>`;
  }

  // ---------------- TODAY ----------------
  function renderToday() {
    const d = ensureDay(VIEW), t = d.targets, e = E.dayTotals(d), p = DB.profile;
    const steps = stepsForDay(VIEW);
    const wk = d.workout;
    const burned = E.sessionKcal(wk, p.weightKg) + E.stepsInfo(steps, p).kcal;
    const left = t.kcal - e.kcal;
    const hour = new Date().getHours();
    const hello = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
    const score = dayScore(d, e, steps);
    let h = `<div class="hello">${hello}${p.name ? ', ' + esc(p.name) : ''} 👋</div>${dayNav()}`;
    if (!DB.settings.key) h += `<div class="card warn" data-act="aiSettings">🔑 Add your AI API key to log meals from photos. <u>Set up</u></div>`;
    h += `<div class="card cal"><div class="ringbox">${ring(e.kcal, t.kcal, 150, 14, 'var(--acc)', `<b>${fmt(Math.abs(left))}</b><small>${left >= 0 ? 'kcal left' : 'kcal over'}</small>`)}</div>
      <div class="calstats"><div><small>Target</small><b>${fmt(t.kcal)}</b></div><div><small>Eaten</small><b>${fmt(e.kcal)}</b></div><div><small>Burned*</small><b>${fmt(burned)}</b></div><div><small>Day score</small><b>${score}</b></div></div></div>`;
    h += `<div class="card">${bar('Protein', e.protein, t.protein, 'g', 'var(--p)')}${bar('Carbs', e.carbs, t.carbs, 'g', 'var(--c)')}${bar('Fat', e.fat, t.fat, 'g', 'var(--f)')}${bar('Fibre', e.fiber, t.fiber, 'g', 'var(--fi)')}${bar('Sugar', e.sugar, t.sugar, 'g', 'var(--su)', true)}${bar('Sodium', e.sodium, t.sodium, 'mg', 'var(--na)', true)}</div>`;
    h += `<div class="grid2"><div class="card mini"><div class="mini-h">💧 Water</div><div class="big">${(d.water / 1000).toFixed(2)}<small> / ${(t.water / 1000).toFixed(1)} L</small></div><div class="track"><div class="fill" style="width:${Math.min(100, d.water / t.water * 100)}%;background:var(--w)"></div></div><div class="row"><button class="chip" data-act="water" data-n="-250">−</button><button class="chip" data-act="water" data-n="250">+250</button><button class="chip" data-act="water" data-n="500">+500</button></div></div>
      <div class="card mini" data-act="tab" data-tab="walk"><div class="mini-h">👟 Steps</div><div class="big">${fmt(steps)}<small> / ${fmt(t.steps)}</small></div><div class="track"><div class="fill" style="width:${Math.min(100, steps / t.steps * 100)}%;background:var(--acc)"></div></div><small class="muted">${E.stepsInfo(steps, p).km} km · ${E.stepsInfo(steps, p).kcal} kcal</small></div></div>`;
    if (wk) h += `<div class="card wk" data-act="tab" data-tab="train"><div class="mini-h">🏋️ ${VIEW === today() ? "Today's" : 'Day'} workout</div><div class="wk-title">${esc(wk.title)}</div><small class="muted">${wk.type === 'rest' ? 'Rest day' : wk.minutes + ' min · ' + wk.exercises.length + ' exercises'} · ${wk.completed ? '✅ Done' : wk.skipped ? '⏭ Skipped' : 'Not done yet'}</small></div>`;
    const reasons = (d.reasons || []).concat((wk && wk.note) || []);
    if (reasons.length) h += `<div class="card"><div class="mini-h">🔁 Adjusted for today</div><ul class="reasons">${reasons.map(r => `<li>${esc(r)}</li>`).join('')}</ul></div>`;
    h += `<div class="quick"><button data-act="photo" data-cam="1">📷<span>Snap meal</span></button><button data-act="photo" data-cam="0">🖼️<span>From gallery</span></button><button data-act="describe">✍️<span>Describe</span></button><button data-act="body">⚖️<span>Weight</span></button></div>`;
    h += `<p class="foot">*Burned = workout + walking estimate. These are already counted in your plan, so you don't need to eat them back.</p>`;
    return h;
  }

  function dayScore(d, e, steps) {
    const t = d.targets; let s = 0;
    const kc = t.kcal ? Math.abs(e.kcal - t.kcal) / t.kcal : 1;
    s += e.kcal ? Math.max(0, 30 - kc * 100) : 0;
    s += Math.min(20, e.protein / t.protein * 20);
    s += Math.min(10, e.fiber / t.fiber * 10);
    s += Math.min(10, (d.water || 0) / t.water * 10);
    s += Math.min(15, steps / t.steps * 15);
    s += d.workout && (d.workout.completed || d.workout.type === 'rest') ? 15 : 0;
    return Math.round(s);
  }

  // ---------------- FOOD ----------------
  const MEALS = ['breakfast', 'lunch', 'snack', 'dinner'];
  function guessMeal() { const h = new Date().getHours(); return h < 11 ? 'breakfast' : h < 16 ? 'lunch' : h < 19 ? 'snack' : 'dinner'; }

  function renderFood() {
    const d = ensureDay(VIEW), e = E.dayTotals(d), t = d.targets;
    let h = dayNav();
    h += `<div class="card totals"><div><b>${fmt(e.kcal)}</b><small>/ ${fmt(t.kcal)} kcal</small></div><div><b>${fmt(e.protein)}g</b><small>protein</small></div><div><b>${fmt(e.carbs)}g</b><small>carbs</small></div><div><b>${fmt(e.fat)}g</b><small>fat</small></div><div><b>${fmt(e.fiber)}g</b><small>fibre</small></div></div>`;
    if (!DB.profile.foodSet) h += `<div class="card warn" data-act="foodPrefs">🍽️ Set your food preferences (veg / non-veg, cuisine, allergies) so meal photos are read correctly. <u>Set now</u></div>`;
    h += `<div class="addrow"><button data-act="photo" data-cam="1">📷 Camera</button><button data-act="photo" data-cam="0">🖼️ Gallery</button><button data-act="describe">✍️ Describe</button><button data-act="manual">➕ Manual</button><button data-act="recent">🕘 Recent</button></div>`;
    MEALS.forEach(mt => {
      const ms = d.meals.map((m, i) => ({ m, i })).filter(x => x.m.type === mt);
      const kc = ms.reduce((a, x) => a + x.m.items.reduce((b, it) => b + (+it.kcal || 0), 0), 0);
      h += `<div class="mealhdr"><b>${mt[0].toUpperCase() + mt.slice(1)}</b><span>${fmt(kc)} kcal</span></div>`;
      if (!ms.length) h += `<div class="empty">Nothing logged</div>`;
      ms.forEach(({ m, i }) => {
        const tot = m.items.reduce((a, it) => ({ k: a.k + (+it.kcal || 0), p: a.p + (+it.protein || 0) }), { k: 0, p: 0 });
        h += `<div class="card meal" data-act="editMeal" data-i="${i}">${m.thumb ? `<img src="${m.thumb}">` : '<div class="noimg">🍽️</div>'}<div class="meal-txt"><b>${esc(m.name || m.items.map(x => x.name).join(', '))}</b><small>${m.items.map(x => esc(x.name)).join(' · ')}</small><small class="muted">${m.time || ''} ${m.confidence ? '· AI ' + m.confidence : ''}</small></div><div class="meal-k"><b>${fmt(tot.k)}</b><small>${fmt(tot.p)}g P</small></div></div>`;
      });
    });
    return h;
  }

  async function photoMeal(camera) {
    if (!AI.hasNative()) return toast('Photos work in the Android app');
    let img;
    try { img = JSON.parse(await AI.call('pickImage', camera ? 'camera' : 'gallery')); }
    catch (e) { if (e.message !== 'cancelled') toast(e.message); return; }
    sheet(`<h3>Analyse meal</h3><img class="preview" src="data:image/jpeg;base64,${img.thumb}"><label>Anything to add? (optional)</label><input id="fnote" placeholder="e.g. 3 rotis, cooked in ghee, half plate rice"><select id="ftype">${MEALS.map(m => `<option ${m === guessMeal() ? 'selected' : ''}>${m}</option>`).join('')}</select><button class="primary" id="go">Analyse with AI</button>`, s => {
      s.querySelector('#go').onclick = async () => {
        const note = s.querySelector('#fnote').value, type = s.querySelector('#ftype').value;
        closeSheet(); busy(true, 'Reading your plate…');
        try {
          const r = await AI.analyzeFood(DB.settings, DB.profile, { b64: img.b64, mime: 'image/jpeg' }, note);
          busy(false);
          editMeal({ type, items: r.items, name: r.meal_name, notes: r.notes, confidence: r.confidence, thumb: 'data:image/jpeg;base64,' + img.thumb }, -1);
        } catch (e) { busy(false); toast(e.message); }
      };
    });
  }

  function describeMeal() {
    sheet(`<h3>Describe your meal</h3><textarea id="fdesc" rows="4" placeholder="e.g. 2 aloo parathas with curd, 1 cup chai with sugar"></textarea><select id="ftype">${MEALS.map(m => `<option ${m === guessMeal() ? 'selected' : ''}>${m}</option>`).join('')}</select><button class="primary" id="go">Estimate with AI</button>`, s => {
      s.querySelector('#go').onclick = async () => {
        const txt = s.querySelector('#fdesc').value.trim(), type = s.querySelector('#ftype').value;
        if (!txt) return;
        closeSheet(); busy(true, 'Estimating…');
        try {
          const r = await AI.analyzeFood(DB.settings, DB.profile, null, txt);
          busy(false);
          editMeal({ type, items: r.items, name: r.meal_name, notes: r.notes, confidence: r.confidence }, -1);
        } catch (e) { busy(false); toast(e.message); }
      };
    });
  }

  const NUM_FIELDS = [['kcal', 'kcal'], ['protein', 'P g'], ['carbs', 'C g'], ['fat', 'F g'], ['fiber', 'Fibre g'], ['sugar', 'Sugar g'], ['sodium', 'Na mg']];
  function blankItem() { return { name: '', portion: '', kcal: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, sugar: 0, sodium: 0 }; }

  function editMeal(meal, index) {
    const m = JSON.parse(JSON.stringify(meal));
    m.items = m.items && m.items.length ? m.items : [blankItem()];
    const draw = () => {
      const tot = E.dayTotals({ meals: [m] });
      sheet(`<h3>${index < 0 ? 'Review meal' : 'Edit meal'}</h3>${m.thumb ? `<img class="preview" src="${m.thumb}">` : ''}
        ${m.notes ? `<p class="muted small">🤖 ${esc(m.notes)}</p>` : ''}
        <div class="row"><select id="mtype">${MEALS.map(x => `<option ${x === m.type ? 'selected' : ''}>${x}</option>`).join('')}</select><input id="mname" placeholder="Meal name" value="${esc(m.name || '')}"></div>
        ${m.items.map((it, i) => `<div class="item" data-i="${i}"><div class="row"><input class="nm" data-f="name" value="${esc(it.name)}" placeholder="Food"><button class="icon del" data-del="${i}">✕</button></div>
          <input class="pt" data-f="portion" value="${esc(it.portion || '')}" placeholder="Portion">
          <div class="nums">${NUM_FIELDS.map(([f, l]) => `<label>${l}<input type="number" inputmode="decimal" data-f="${f}" value="${it[f] || 0}"></label>`).join('')}</div>
          <div class="row scale">${[0.5, 0.75, 1.25, 1.5, 2].map(x => `<button class="chip" data-scale="${i}" data-x="${x}">×${x}</button>`).join('')}</div></div>`).join('')}
        <button class="ghost" id="additem">+ Add item</button>
        <div class="card totals small"><div><b>${fmt(tot.kcal)}</b><small>kcal</small></div><div><b>${tot.protein}g</b><small>P</small></div><div><b>${tot.carbs}g</b><small>C</small></div><div><b>${tot.fat}g</b><small>F</small></div><div><b>${tot.fiber}g</b><small>fibre</small></div></div>
        <button class="primary" id="savemeal">Save</button>${index >= 0 ? '<button class="danger" id="delmeal">Delete meal</button>' : ''}`, s => {
        const sync = () => {
          m.type = s.querySelector('#mtype').value; m.name = s.querySelector('#mname').value;
          s.querySelectorAll('.item').forEach(el => {
            const it = m.items[+el.dataset.i];
            el.querySelectorAll('[data-f]').forEach(inp => { const f = inp.dataset.f; it[f] = inp.type === 'number' ? (+inp.value || 0) : inp.value; });
          });
        };
        s.querySelectorAll('[data-del]').forEach(b => b.onclick = () => { sync(); m.items.splice(+b.dataset.del, 1); if (!m.items.length) m.items.push(blankItem()); draw(); });
        s.querySelectorAll('[data-scale]').forEach(b => b.onclick = () => {
          sync(); const it = m.items[+b.dataset.scale], x = +b.dataset.x;
          NUM_FIELDS.forEach(([f]) => it[f] = Math.round((+it[f] || 0) * x * 10) / 10); it.kcal = Math.round(it.kcal);
          if (it.grams) it.grams = Math.round(it.grams * x);
          it.portion = (it.portion ? it.portion + ' ' : '') + '×' + x; draw();
        });
        s.querySelector('#additem').onclick = () => { sync(); m.items.push(blankItem()); draw(); };
        s.querySelector('#savemeal').onclick = () => {
          sync(); m.items = m.items.filter(it => it.name || it.kcal);
          if (!m.items.length) return toast('Add at least one item');
          const d = ensureDay(VIEW);
          if (index < 0) { m.time = new Date().toTimeString().slice(0, 5); d.meals.push(m); } else d.meals[index] = m;
          rememberFoods(m.items); save(); closeSheet(); render(); toast('Meal saved');
        };
        const del = s.querySelector('#delmeal');
        if (del) del.onclick = () => { if (!confirm('Delete this meal?')) return; ensureDay(VIEW).meals.splice(index, 1); save(); closeSheet(); render(); };
      });
    };
    draw();
  }

  function rememberFoods(items) {
    items.forEach(it => {
      const key = (it.name + '|' + (it.portion || '')).toLowerCase();
      DB.recentFoods = DB.recentFoods.filter(r => (r.name + '|' + (r.portion || '')).toLowerCase() !== key);
      DB.recentFoods.unshift(Object.assign({}, it));
    });
    DB.recentFoods = DB.recentFoods.slice(0, 60);
  }

  function recentFoods() {
    if (!DB.recentFoods.length) return toast('Foods you log will appear here');
    const sel = new Set();
    sheet(`<h3>Recent foods</h3><input id="rq" placeholder="Search…"><div id="rl"></div><select id="ftype">${MEALS.map(m => `<option ${m === guessMeal() ? 'selected' : ''}>${m}</option>`).join('')}</select><button class="primary" id="addsel">Add selected</button>`, s => {
      const list = () => {
        const q = s.querySelector('#rq').value.toLowerCase();
        s.querySelector('#rl').innerHTML = DB.recentFoods.map((r, i) => ({ r, i })).filter(x => !q || x.r.name.toLowerCase().includes(q)).map(({ r, i }) => `<label class="pick"><input type="checkbox" data-i="${i}" ${sel.has(i) ? 'checked' : ''}><span><b>${esc(r.name)}</b><small>${esc(r.portion || '')} · ${fmt(r.kcal)} kcal · ${r.protein}g P</small></span></label>`).join('');
        s.querySelectorAll('#rl input').forEach(c => c.onchange = () => c.checked ? sel.add(+c.dataset.i) : sel.delete(+c.dataset.i));
      };
      s.querySelector('#rq').oninput = list; list();
      s.querySelector('#addsel').onclick = () => {
        if (!sel.size) return toast('Pick at least one');
        const items = [...sel].map(i => Object.assign({}, DB.recentFoods[i]));
        closeSheet(); editMeal({ type: s.querySelector('#ftype').value, items }, -1);
      };
    });
  }

  // ---------------- TRAIN ----------------
  function renderTrain() {
    const d = ensureDay(VIEW); const w = d.workout;
    let h = dayNav();
    if (!w) return h + '<div class="empty">No workout for this day.</div>';
    const st = w.completed ? '<span class="pill ok">✅ Completed</span>' : w.skipped ? '<span class="pill">⏭ Skipped</span>' : '';
    h += `<div class="card"><div class="wk-title">${esc(w.title)} ${st}</div><small class="muted">${w.type === 'rest' ? 'Rest & recover' : `${w.minutes} min · ~${Math.round(w.met * DB.profile.weightKg * w.minutes / 60)} kcal`}${w.source === 'ai' ? ' · AI designed' : w.source === 'custom' ? ' · your choice' : ''}</small>
      ${(w.note || []).length ? `<ul class="reasons">${[].concat(w.note).map(n => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
      ${w.warmup ? `<p class="warm">🔥 ${esc(w.warmup)}</p>` : ''}</div>`;
    w.exercises.forEach((x, i) => {
      const hint = E.overloadHint(x.id, DB.exLog[x.id], x.reps);
      const logs = x.log || [];
      h += `<div class="card ex"><div class="ex-h"><b>${i + 1}. ${esc(x.name)}</b><span>${x.sets} × ${esc(x.reps)}${x.rest ? ` · rest ${x.rest}s` : ''}</span></div><small class="muted">${esc(x.cue || '')}</small>${hint ? `<small class="hint">📈 ${esc(hint)}</small>` : ''}
        <div class="sets">${Array.from({ length: x.sets }, (_, s) => `<div class="set ${x.done[s] ? 'on' : ''}"><button class="chk" data-act="set" data-e="${i}" data-s="${s}">${x.done[s] ? '✓' : s + 1}</button>${x.pat === 'cardio' || x.pat === 'mobility' ? '' : `<input type="number" inputmode="decimal" placeholder="kg" data-log="kg" data-e="${i}" data-s="${s}" value="${logs[s] && logs[s].kg || ''}"><input type="number" inputmode="numeric" placeholder="reps" data-log="reps" data-e="${i}" data-s="${s}" value="${logs[s] && logs[s].reps || ''}">`}</div>`).join('')}</div></div>`;
    });
    if (VIEW === today() || !w.completed) {
      h += `<div class="stack">${w.completed ? '' : `<button class="primary" data-act="complete">✅ Mark workout complete</button>`}<button class="ghost" data-act="changeWk">🔄 Change today's workout</button>${!w.completed && !w.skipped ? `<button class="ghost" data-act="skipWk">⏭ Skip (move it to tomorrow)</button>` : ''}${w.completed ? `<button class="ghost" data-act="undoWk">↩ Undo complete</button>` : ''}</div>`;
    }
    h += weekStrip();
    return h;
  }

  function weekStrip() {
    let h = '<div class="card"><div class="mini-h">Last 7 days</div><div class="week">';
    for (let i = 6; i >= 0; i--) {
      const k = E.addDays(today(), -i), d = DB.days[k], w = d && d.workout;
      const ic = !w ? '·' : w.completed ? '✅' : w.type === 'rest' || w.type === 'cardio' ? '🚶' : w.skipped ? '⏭' : k === today() ? '⏳' : '❌';
      h += `<div><small>${new Date(k + 'T12:00').toLocaleDateString('en-IN', { weekday: 'narrow' })}</small><span>${ic}</span></div>`;
    }
    return h + '</div></div>';
  }

  function changeWorkout() {
    const opts = [
      ['kettlebell|full', '🔔 Kettlebell full body'], ['kettlebell|upper', '🔔 Kettlebell upper'], ['kettlebell|lower', '🔔 Kettlebell lower'], ['kettlebell|cond', '🔔 Kettlebell conditioning'],
      ['bodyweight|full', '🤸 Bodyweight full body'], ['dumbbell|full', '🏋️ Dumbbell full body'], ['gym|full', '🏢 Gym full body'],
      ['auto|upper', '💪 Upper body'], ['auto|lower', '🦵 Lower body'], ['bodyweight|cond', '⚡ HIIT / cardio circuit'], ['auto|mobility', '🧘 Mobility & stretching'], ['walk', '🚶 Walk only'], ['rest', '😴 Rest day']
    ];
    sheet(`<h3>Change today's workout</h3><label>Time available</label><div class="row" id="mins">${[20, 30, 45, 60].map(m => `<button class="chip ${m === (DB.profile.sessionMin || 45) ? 'sel' : ''}" data-m="${m}">${m} min</button>`).join('')}</div>
      <div class="opts">${opts.map(([v, l]) => `<button class="opt" data-v="${v}">${l}</button>`).join('')}</div>
      <label>Or ask the AI coach for anything</label><textarea id="wreq" rows="2" placeholder="e.g. kettlebell only, focus on shoulders and abs, no jumping"></textarea><button class="primary" id="aiwk">Design with AI</button>
      <button class="ghost" id="regen">🎲 Same type, different exercises</button>`, s => {
      let mins = DB.profile.sessionMin || 45;
      s.querySelectorAll('#mins .chip').forEach(b => b.onclick = () => { mins = +b.dataset.m; s.querySelectorAll('#mins .chip').forEach(x => x.classList.toggle('sel', x === b)); });
      s.querySelectorAll('.opt').forEach(b => b.onclick = () => { setWorkout(b.dataset.v, mins); closeSheet(); });
      s.querySelector('#regen').onclick = () => {
        const d = ensureDay(VIEW), w = d.workout;
        if (w.type === 'rest' || w.type === 'cardio' || w.source === 'ai') return toast('Pick a type above instead');
        const n = E.buildSession(DB.profile, { type: w.type, mode: w.mode, minutes: w.minutes, seed: VIEW + Math.random(), history: [w.exercises.map(e => e.id)] });
        n.note = w.note; n.source = w.source; n.advances = w.advances; d.workout = n; save(); closeSheet(); render();
      };
      s.querySelector('#aiwk').onclick = async () => {
        const req = s.querySelector('#wreq').value.trim(); if (!req) return toast('Type what you want');
        closeSheet(); busy(true, 'Designing your session…');
        try {
          const recent = pastDays(VIEW, 3).map(x => `${x.date}: ${x.workout ? x.workout.title + (x.workout.completed ? ' (done)' : ' (not done)') : 'none'}`).join('; ') || 'none';
          const r = await AI.customWorkout(DB.settings, DB.profile, req, mins, recent);
          const type = E.TEMPLATES[r.type] || r.type === 'cardio' ? r.type : 'full';
          const groups = { full: ['legs', 'push', 'pull'], upper: ['push', 'pull'], lower: ['legs'], push: ['push'], pull: ['pull'], legs: ['legs'] }[type] || [];
          const d = ensureDay(VIEW);
          d.workout = { type, mode: 'ai', title: r.title || 'Custom session', minutes: +r.minutes || mins, warmup: r.warmup, met: type === 'cond' ? 8 : type === 'mobility' ? 2.5 : 5.5, groups, source: 'ai', advances: false,
            note: [r.note || 'Designed by AI from your request.'],
            exercises: (r.exercises || []).map((x, i) => ({ id: 'ai_' + String(x.name).toLowerCase().replace(/[^a-z0-9]+/g, '_'), name: x.name, pat: 'ai', cue: x.cue, sets: Math.max(1, Math.min(8, +x.sets || 3)), reps: String(x.reps || '10'), rest: +x.rest || 60, done: [] })) };
          save(); busy(false); render();
        } catch (e) { busy(false); toast(e.message); }
      };
    });
  }

  function setWorkout(v, mins) {
    const d = ensureDay(VIEW), p = DB.profile;
    let w;
    if (v === 'rest') w = { type: 'rest', mode: 'auto', title: 'Rest Day', minutes: 0, warmup: null, exercises: [], met: 1, groups: [], note: ['Recovery is where you grow. Still aim for your step target.'] };
    else if (v === 'walk') w = E.cardioSession(p, mins, 'walk');
    else {
      const [mode, type] = v.split('|');
      w = E.buildSession(p, { type, mode, minutes: mins, seed: VIEW + v, history: pastDays(VIEW, 4).map(x => x.workout && x.workout.exercises ? x.workout.exercises.map(e => e.id) : []) });
      w.note = [`You chose ${w.title.toLowerCase()} today. Tomorrow's plan will adjust around the muscles this works.`];
    }
    w.source = 'custom'; w.advances = false;
    d.workout = w; save(); render();
  }

  function completeWorkout() {
    const d = ensureDay(VIEW), w = d.workout;
    syncSetInputs();
    w.completed = true; w.skipped = false;
    w.exercises.forEach(x => {
      const sets = (x.log || []).filter(s => s && s.reps);
      if (sets.length) {
        DB.exLog[x.id] = (DB.exLog[x.id] || []).filter(l => l.date !== VIEW);
        DB.exLog[x.id].push({ date: VIEW, sets }); DB.exLog[x.id] = DB.exLog[x.id].slice(-20);
      }
      x.done = Array.from({ length: x.sets }, () => true);
    });
    if (w.advances && !w.rotationCounted) { DB.state.rotation = (DB.state.rotation || 0) + 1; w.rotationCounted = true; }
    replanTomorrowIfFuture();
    save(); render(); toast('Great work! 💪 Tomorrow adjusts around this.');
  }
  function replanTomorrowIfFuture() { const k = E.addDays(VIEW, 1); if (DB.days[k] && DB.days[k].workout && !DB.days[k].workout.completed && DB.days[k].workout.source === 'plan') planWorkout(k); }

  function syncSetInputs() {
    const d = DB.days[VIEW]; if (!d || !d.workout) return;
    document.querySelectorAll('[data-log]').forEach(inp => {
      const x = d.workout.exercises[+inp.dataset.e]; if (!x) return;
      x.log = x.log || []; const s = +inp.dataset.s;
      x.log[s] = x.log[s] || {}; x.log[s][inp.dataset.log] = inp.value ? +inp.value : '';
    });
  }

  // ---------------- WALK ----------------
  function renderWalk() {
    refreshSteps();
    const d = ensureDay(VIEW), p = DB.profile, steps = stepsForDay(VIEW), t = d.targets.steps;
    const info = E.stepsInfo(steps, p);
    let h = dayNav();
    if (AI.hasNative() && !STEPS.available) h += `<div class="card warn">This phone has no step-counter sensor. Add steps manually below.</div>`;
    else if (AI.hasNative() && !STEPS.granted) h += `<div class="card warn" data-act="stepPerm">👟 Allow <b>Physical activity</b> permission so I can count your steps. <u>Allow</u></div>`;
    h += `<div class="card center"><div class="ringbox">${ring(steps, t, 190, 16, 'var(--acc)', `<b>${fmt(steps)}</b><small>of ${fmt(t)} steps</small>`)}</div>
      <div class="calstats"><div><small>Distance</small><b>${info.km} km</b></div><div><small>Burned</small><b>${info.kcal} kcal</b></div><div><small>Left</small><b>${fmt(Math.max(0, t - steps))}</b></div><div><small>≈ Walk</small><b>${Math.max(0, Math.round((t - steps) / 100))} min</b></div></div></div>`;
    h += `<div class="card"><div class="mini-h">Add steps manually</div><small class="muted">For treadmill walks or when the phone wasn't with you. Manual today: ${fmt(d.stepsManual || 0)}</small><div class="row"><button class="chip" data-act="addSteps" data-n="1000">+1,000</button><button class="chip" data-act="addSteps" data-n="2000">+2,000</button><button class="chip" data-act="addSteps" data-n="5000">+5,000</button><button class="chip" data-act="addSteps" data-n="custom">Custom</button><button class="chip" data-act="addSteps" data-n="reset">Reset</button></div></div>`;
    // 14-day chart
    const days = []; for (let i = 13; i >= 0; i--) { const k = E.addDays(today(), -i); days.push({ k, v: stepsForDay(k), t: (DB.days[k] && DB.days[k].targets && DB.days[k].targets.steps) || t }); }
    const max = Math.max(...days.map(x => Math.max(x.v, x.t)), 1);
    const W = 340, H = 150, bw = W / 14;
    const bars = days.map((x, i) => { const bh = x.v / max * (H - 20); return `<rect x="${i * bw + 3}" y="${H - bh}" width="${bw - 6}" height="${bh}" rx="3" fill="${x.v >= x.t ? 'var(--acc)' : 'var(--dim)'}"/><text x="${i * bw + bw / 2}" y="${H + 12}" text-anchor="middle">${+x.k.slice(8)}</text>`; }).join('');
    const avg = Math.round(days.reduce((a, x) => a + x.v, 0) / 14), hit = days.filter(x => x.v >= x.t).length;
    h += `<div class="card"><div class="mini-h">Last 14 days</div><svg class="chart" viewBox="0 -4 ${W} ${H + 18}">${bars}</svg><div class="calstats"><div><small>Average</small><b>${fmt(avg)}</b></div><div><small>Target hit</small><b>${hit}/14 days</b></div><div><small>Best</small><b>${fmt(Math.max(...days.map(x => x.v)))}</b></div></div></div>`;
    return h;
  }

  // ---------------- ME ----------------
  function weights() {
    return Object.keys(DB.days).sort().filter(k => DB.days[k].weight).map(k => ({ date: k, kg: DB.days[k].weight }));
  }
  function renderMe() {
    const p = DB.profile, bt = E.baseTargets(p), ws = weights();
    const start = p.startWeightKg || p.weightKg;
    const prog = p.targetWeightKg !== start ? Math.max(0, Math.min(100, (start - p.weightKg) / (start - p.targetWeightKg) * 100)) : 100;
    const wk = E.weeksToGoal(p);
    let h = `<div class="card"><div class="mini-h">⚖️ Body</div><div class="calstats"><div><small>Now</small><b>${p.weightKg} kg</b></div><div><small>Target</small><b>${p.targetWeightKg} kg</b></div><div><small>BMI</small><b>${E.bmi(p).toFixed(1)}</b></div><div><small>ETA</small><b>${wk ? wk + ' wk' : '—'}</b></div></div>
      <div class="track"><div class="fill" style="width:${prog}%;background:var(--acc)"></div></div><small class="muted">${prog.toFixed(0)}% of the way from ${start} kg · goal: ${bt.goal === 'lose' ? 'fat loss' : bt.goal === 'gain' ? 'muscle gain' : 'recomposition'} → ${esc(p.targetBody)}</small>
      ${bt.deadline ? `<p class="small aiinfo">${esc(deadlineText(p))}</p>` : ''}
      ${weightChart(ws)}<button class="primary" data-act="body">Log weight / waist / sleep</button></div>`;
    h += `<div class="card"><div class="mini-h">🎯 How your targets are set</div><div class="kv"><span>BMR (at rest)</span><b>${fmt(bt.bmr)} kcal</b><span>Maintenance (TDEE)</span><b>${fmt(bt.tdee)} kcal</b><span>${bt.delta < 0 ? 'Deficit' : 'Surplus'}${p.calibration ? ' (incl. trend fix ' + (p.calibration > 0 ? '+' : '') + p.calibration + ')' : ''}</span><b>${bt.delta > 0 ? '+' : ''}${fmt(bt.delta)} kcal</b><span>Base calories</span><b>${fmt(bt.kcal)} kcal</b><span>Protein</span><b>${bt.protein} g</b><span>Carbs / Fat</span><b>${bt.carbs} / ${bt.fat} g</b><span>Fibre</span><b>${bt.fiber} g</b><span>Water</span><b>${(bt.water / 1000).toFixed(1)} L</b><span>Steps</span><b>${fmt(bt.steps)}</b><span>Expected change</span><b>${bt.ratePerWeek ? (bt.goal === 'lose' ? '−' : '+') + bt.ratePerWeek + ' kg/wk' : '—'}</b></div><small class="muted">Each day's targets start here and then change based on the day before. Logging your weight weekly lets the app correct the plan from your real trend.</small></div>`;
    h += `<div class="card"><div class="mini-h">🤖 Ask your coach</div><div class="chat">${DB.chat.slice(-6).map(m => `<div class="msg ${m.role}">${esc(m.text).replace(/\n/g, '<br>')}</div>`).join('') || '<small class="muted">Ask anything: "What should I eat for dinner to hit protein?", "My knee hurts on lunges, what instead?"</small>'}</div><div class="row"><input id="cq" placeholder="Ask…"><button class="primary sm" data-act="ask">Send</button></div></div>`;
    h += `<div class="stack"><button class="ghost" data-act="editProfile">👤 Edit profile & goals</button><button class="ghost" data-act="foodPrefs">🍽️ Food preferences</button><button class="ghost" data-act="aiSettings">🔑 AI settings</button><button class="ghost" data-act="backup">💾 Export backup</button><button class="ghost" data-act="restore">📂 Import backup</button><button class="danger" data-act="reset">Reset everything</button></div><p class="foot">GymCoach · your data stays on this phone. Not medical advice: check with a doctor before big changes, especially with health conditions.</p>`;
    return h;
  }

  function weightChart(ws) {
    if (ws.length < 2) return '<p class="muted small">Log your weight at least twice to see a trend chart.</p>';
    const pts = ws.slice(-60), W = 340, H = 120;
    const lo = Math.min(...pts.map(x => x.kg), DB.profile.targetWeightKg) - 0.5, hi = Math.max(...pts.map(x => x.kg)) + 0.5;
    const t0 = pts[0].date, span = Math.max(1, E.daysBetween(t0, pts[pts.length - 1].date));
    const X = k => E.daysBetween(t0, k) / span * (W - 20) + 10, Y = kg => H - (kg - lo) / (hi - lo) * H;
    const line = pts.map((x, i) => `${i ? 'L' : 'M'}${X(x.date).toFixed(1)},${Y(x.kg).toFixed(1)}`).join(' ');
    const ty = Y(DB.profile.targetWeightKg);
    return `<svg class="chart" viewBox="0 -6 ${W} ${H + 24}"><line x1="0" x2="${W}" y1="${ty}" y2="${ty}" stroke="var(--dim)" stroke-dasharray="4 4"/><text x="${W - 4}" y="${ty - 4}" text-anchor="end">target ${DB.profile.targetWeightKg}</text><path d="${line}" fill="none" stroke="var(--acc)" stroke-width="2.5"/>${pts.map(x => `<circle cx="${X(x.date)}" cy="${Y(x.kg)}" r="3" fill="var(--acc)"/>`).join('')}<text x="10" y="${H + 16}">${pts[0].date.slice(5)}</text><text x="${W - 10}" y="${H + 16}" text-anchor="end">${pts[pts.length - 1].date.slice(5)}</text></svg>`;
  }

  function logBody() {
    const d = ensureDay(VIEW);
    sheet(`<h3>Log body · ${VIEW === today() ? 'today' : VIEW}</h3><label>Weight (kg)</label><input id="bw" type="number" inputmode="decimal" step="0.1" value="${d.weight || ''}" placeholder="${DB.profile.weightKg}"><label>Waist (cm, optional)</label><input id="bwa" type="number" inputmode="decimal" value="${d.waist || ''}"><label>Sleep last night (hours)</label><input id="bs" type="number" inputmode="decimal" step="0.5" value="${d.sleep || ''}"><small class="muted">Tip: weigh in the morning after the toilet, before eating.</small><button class="primary" id="sv">Save</button>`, s => {
      s.querySelector('#sv').onclick = () => {
        const w = +s.querySelector('#bw').value, wa = +s.querySelector('#bwa').value, sl = +s.querySelector('#bs').value;
        if (w) {
          d.weight = w;
          const ws = weights(); const latest = ws[ws.length - 1];
          if (latest) DB.profile.weightKg = latest.kg;
          // trend calibration
          const last14 = []; for (let i = 1; i <= 14; i++) last14.push(DB.days[E.addDays(today(), -i)]);
          const adherence = last14.filter(x => x && x.meals && x.meals.length).length / 14;
          const c = E.calibrate(DB.profile, ws, adherence, today());
          if (c && c.note) { DB.profile.calibration = c.calibration; DB.profile.lastCalibrated = today(); if (c.calibration !== undefined) toast(c.note); }
          if (!DB.days[today()].meals.length) recomputeToday();
        }
        if (wa) d.waist = wa; if (sl) d.sleep = sl;
        save(); closeSheet(); render(); if (w) toast('Saved. Targets updated for your new weight.');
      };
    });
  }

  async function askCoach() {
    const q = ($('#cq') || {}).value; if (!q || !q.trim()) return;
    DB.chat.push({ role: 'user', text: q.trim() }); save(); render();
    busy(true, 'Coach is thinking…');
    try {
      const a = await AI.coach(DB.settings, contextSummary(), DB.chat.slice(0, -1), q.trim());
      DB.chat.push({ role: 'coach', text: a.trim() }); DB.chat = DB.chat.slice(-30); save();
    } catch (e) { toast(e.message); DB.chat.pop(); }
    busy(false); render();
  }

  function contextSummary() {
    const p = DB.profile, bt = E.baseTargets(p);
    let s = `Profile: ${p.sex === 'f' ? 'female' : 'male'}, ${p.age}y, ${p.heightCm}cm, ${p.weightKg}kg → target ${p.targetWeightKg}kg, ${p.targetBody}. Diet: ${p.diet || 'not set'}. Allergies: ${p.allergies || 'none'}. Injuries: ${Object.keys(p.injuries || {}).filter(k => p.injuries[k]).join(', ') || 'none'} ${p.injuryNotes || ''}. Base targets: ${bt.kcal} kcal, ${bt.protein}g protein, ${bt.fiber}g fibre, ${bt.steps} steps.\n`;
    for (let i = 6; i >= 0; i--) {
      const k = E.addDays(today(), -i), d = DB.days[k]; if (!d || !d.targets) continue;
      const e = E.dayTotals(d);
      s += `${k}: ate ${e.kcal}/${d.targets.kcal} kcal, P ${e.protein}/${d.targets.protein}g, fibre ${e.fiber}/${d.targets.fiber}g, water ${d.water}ml, steps ${stepsForDay(k)}/${d.targets.steps}, workout: ${d.workout ? d.workout.title + (d.workout.completed ? ' done' : ' not done') : '-'}${d.weight ? ', weight ' + d.weight : ''}${d.sleep ? ', sleep ' + d.sleep + 'h' : ''}. Foods: ${(d.meals || []).map(m => m.items.map(x => x.name).join('+')).join('; ').slice(0, 200)}\n`;
    }
    return s;
  }

  // ---------------- profile / onboarding ----------------
  const INJURIES = [['knee', 'Knees'], ['back', 'Lower back'], ['shoulder', 'Shoulders'], ['neck', 'Neck'], ['wrist', 'Wrists'], ['elbow', 'Elbows'], ['hip', 'Hips'], ['ankle', 'Ankles']];
  const HOME_EQ = [['kettlebell', '🔔 Kettlebell(s)'], ['dumbbells', '🏋️ Dumbbells'], ['pullupBar', '🪜 Pull-up bar'], ['bands', '🎗️ Resistance bands'], ['barbell', '🏋️ Barbell & plates'], ['bench', '🪑 Bench']];
  // Photos picked during setup/edit live here until they're analysed (full-size images aren't stored).
  let PH = { body: null, equip: [] };

  // Body-type picker as a dropdown: the button shows the chosen picture, the list shows all pictures.
  function bodyPicker(name, types, selected, sex, placeholder) {
    const B = window.Bodies, cur = B.TYPES[selected];
    return `<div class="dd bodydd" data-name="${name}"><button type="button" class="dd-btn body-btn" data-dd="1">
        ${cur ? `<span class="mini">${B.svg(selected, sex)}</span><span class="bt"><b>${cur.label}</b><small>${cur.sub}</small></span>` : `<span class="bt muted">${placeholder}</span>`}<i>▾</i></button>
      <div class="dd-list"><div class="bodies ${types.length === 4 ? 'four' : ''}">${types.map(t => `<button type="button" class="bodycard ${t === selected ? 'sel' : ''}" data-body="${name}" data-v="${t}">${B.svg(t, sex)}<b>${B.TYPES[t].label}</b><small>${B.TYPES[t].sub}</small></button>`).join('')}</div></div>
      <input type="hidden" name="${name}" value="${selected || ''}"></div>`;
  }

  function deadlineText(p) {
    const t = E.baseTargets(p), d = t.deadline;
    if (!d) return '';
    const dir = t.goal === 'lose' ? 'lose' : 'gain', diff = Math.abs(p.targetWeightKg - p.weightKg).toFixed(1);
    if (d.capped) return `⚠️ To ${dir} ${diff} kg in ${d.monthsLeft} months you'd need ${d.need} kg a week, which isn't safe. The plan goes as fast as is safe (${d.rate} kg/week) and you'll get there in about ${Math.round(d.etaWeeks / 4.35)} months instead.`;
    return `🎯 To ${dir} ${diff} kg in ${d.monthsLeft} months: ${d.rate} kg a week. Your food, steps${t.push !== 'normal' ? ' and workouts (with a fat-burning finisher)' : ' and workouts'} are set for that.`;
  }

  function injuryLabel(inj) {
    const on = INJURIES.filter(([k]) => inj[k]).map(([, l]) => l);
    return on.length ? on.join(', ') : 'None';
  }

  function profileForm(p, first) {
    p = p || {};
    const eq = p.equipment || {}, inj = p.injuries || {}, sex = p.sex || 'm', where = p.trainWhere || (eq.gym ? 'gym' : '');
    const opt = (val, list) => list.map(([v, l]) => `<option value="${v}" ${String(val) === String(v) ? 'selected' : ''}>${l}</option>`).join('');
    const bodyThumb = PH.body ? 'data:image/jpeg;base64,' + PH.body.thumb : p.bodyPhoto;
    return `<form id="pf" class="pf">
      ${first ? '<h2>Let\'s build your plan 💪</h2><p class="muted">Answer once. You can change anything later in Me → Edit profile.</p>' : '<h3>Edit profile & goals</h3>'}
      <fieldset><legend>About you</legend>
        <label>Name</label><input name="name" value="${esc(p.name || '')}">
        <div class="row"><div><label>Sex</label><select name="sex">${opt(sex, [['m', 'Male'], ['f', 'Female']])}</select></div><div><label>Age</label><input name="age" type="number" inputmode="numeric" required value="${p.age || ''}"></div></div>
        <div class="row"><div><label>Height (cm)</label><input name="heightCm" type="number" inputmode="decimal" required value="${p.heightCm || ''}"></div><div><label>Weight (kg)</label><input name="weightKg" type="number" step="0.1" inputmode="decimal" required value="${p.weightKg || ''}"></div></div>
        <label>Daily activity (job + lifestyle)</label><select name="activity">${opt(p.activity || 'light', [['sedentary', 'Sedentary: desk job, little walking'], ['light', 'Light: some walking, training 2–3×/wk'], ['moderate', 'Moderate: on feet often / training 4–5×/wk'], ['active', 'Very active: physical job / training 6×/wk']])}</select>
      </fieldset>
      <fieldset><legend>Your body now</legend>
        <label>Current body type</label>
        ${bodyPicker('bodyType', window.Bodies.CURRENT, p.bodyType, sex, 'Choose your current body type')}
        <div class="photo-row">
          <div id="bodythumb">${bodyThumb ? `<img src="${bodyThumb}">` : '<div class="noimg">🧍</div>'}</div>
          <div><b>Upload your picture</b><small class="muted">Front view, fitted clothes, good light. It stays on your phone and is only sent to your AI to estimate body type and body fat.</small>
          <div class="row"><button type="button" class="chip" data-pick="body" data-cam="1">📷 Camera</button><button type="button" class="chip" data-pick="body" data-cam="0">🖼️ Gallery</button>${bodyThumb ? '<button type="button" class="chip" data-pick="bodyclear">✕ Remove</button>' : ''}</div></div>
        </div>
        ${p.aiBody ? `<p class="small aiinfo">🤖 AI read your photo as <b>${esc((window.Bodies.TYPES[p.aiBody.type] || {}).label || '—')}</b>${p.aiBody.bf ? ', about <b>' + p.aiBody.bf + '% body fat</b>' : ''}. ${esc(p.aiBody.notes || '')}</p>` : ''}
        <label>Body fat % (optional, if you know it)</label><input name="bodyFat" type="number" inputmode="decimal" value="${p.bodyFat || ''}">
      </fieldset>
      <fieldset><legend>Your target</legend>
        <div class="row"><div><label>Target weight (kg)</label><input name="targetWeightKg" type="number" step="0.1" inputmode="decimal" required value="${p.targetWeightKg || ''}"></div><div style="${p.targetMonths ? 'opacity:.4' : ''}"><label>Pace${p.targetMonths ? ' (deadline set)' : ''}</label><select name="pace">${opt(p.pace || 'normal', [['gentle', 'Gentle'], ['normal', 'Normal'], ['fast', 'Fast']])}</select></div></div>
        <label>Target time in months (optional)</label><select name="targetMonths">${opt(p.targetMonths || '', [['', 'No deadline (use pace)'], [1, '1 month'], [2, '2 months'], [3, '3 months'], [4, '4 months'], [5, '5 months'], [6, '6 months'], [8, '8 months'], [9, '9 months'], [12, '12 months'], [18, '18 months'], [24, '24 months']])}</select>
        ${p.targetDate && p.weightKg && p.targetWeightKg ? `<p class="small aiinfo">${esc(deadlineText(p))}</p>` : ''}
        <label>Body you want</label>
        ${bodyPicker('targetBody', window.Bodies.TARGET, p.targetBody, sex, 'Choose the body you want')}
      </fieldset>
      <fieldset><legend>Training</legend>
        <label>Where will you train?</label>
        <div class="seg">${[['gym', '🏢 Gym'], ['home', '🏠 Home'], ['both', '🔁 Both']].map(([v, l]) => `<label><input type="radio" name="trainWhere" value="${v}" ${where === v ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div>
        <div id="homebox" class="${where === 'home' || where === 'both' ? '' : 'hide'}">
          <label>Your home equipment</label>
          <p class="muted small">Upload photos of whatever you have (kettlebells, dumbbells, bar, bands…). The AI will identify it and read the weights.</p>
          <div class="thumbs" id="eqthumbs">${equipThumbs(p)}</div>
          <div class="row"><button type="button" class="chip" data-pick="equip" data-cam="1">📷 Camera</button><button type="button" class="chip" data-pick="equip" data-cam="0">🖼️ Gallery</button></div>
          ${p.aiEquip ? `<p class="small aiinfo">🤖 ${esc(p.aiEquip)}</p>` : ''}
          <details class="manual" ${HOME_EQ.some(([k]) => eq[k]) ? 'open' : ''}><summary>Or tick it yourself</summary>
            <div class="checks">${HOME_EQ.map(([k, l]) => `<label><input type="checkbox" name="eq_${k}" ${eq[k] ? 'checked' : ''}> ${l}</label>`).join('')}</div>
            <div class="row"><div><label>Kettlebell weights</label><input name="kbWeights" value="${esc(eq.kbWeights || '')}" placeholder="e.g. 12, 16 kg"></div><div><label>Dumbbell weights</label><input name="dbWeights" value="${esc(eq.dbWeights || '')}" placeholder="e.g. 5–20 kg"></div></div>
          </details>
        </div>
        <div class="row"><div><label>Days per week</label><select name="trainDays">${opt(p.trainDays || 4, [[2, '2'], [3, '3'], [4, '4'], [5, '5'], [6, '6']])}</select></div><div><label>Minutes / session</label><select name="sessionMin">${opt(p.sessionMin || 45, [[20, '20'], [30, '30'], [45, '45'], [60, '60']])}</select></div></div>
        <label>Injuries or weak spots</label>
        <div class="dd" id="injdd"><button type="button" class="dd-btn" data-dd="1"><span>${injuryLabel(inj)}</span><i>▾</i></button>
          <div class="dd-list">${INJURIES.map(([k, l]) => `<label><input type="checkbox" name="inj_${k}" ${inj[k] ? 'checked' : ''}> ${l}</label>`).join('')}</div></div>
        <input name="injuryNotes" value="${esc(p.injuryNotes || '')}" placeholder="Other conditions (BP, diabetes, etc.)">
      </fieldset>
      ${first ? `<fieldset><legend>AI (for photos & coach)</legend>
        <label>Provider</label><select name="provider"><option value="gemini">Google Gemini (has a free tier)</option><option value="claude">Anthropic Claude</option></select>
        <label>API key (needed to read your photos; you can add it later)</label><input name="key" type="password" autocomplete="off" placeholder="Paste key">
      </fieldset>` : ''}
      <button class="primary" type="submit">${first ? 'Create my plan' : 'Save'}</button>
    </form>`;
  }

  function equipThumbs(p) {
    const saved = (p && p.equipPhotos) || [];
    const fresh = PH.equip.map(x => 'data:image/jpeg;base64,' + x.thumb);
    return saved.concat(fresh).map((src, i) => `<div class="th"><img src="${src}"><button type="button" data-pick="eqdel" data-i="${i}">✕</button></div>`).join('');
  }

  // Wires up the interactive parts of the profile form (inside #view or a sheet).
  function bindProfileForm(root, p) {
    const form = root.querySelector('#pf');
    form.addEventListener('click', async ev => {
      const card = ev.target.closest('[data-body]');
      if (card) {
        const name = card.dataset.body;
        form.querySelector(`input[name=${name}]`).value = card.dataset.v;
        redraw();
        return;
      }
      const ddb = ev.target.closest('[data-dd]');
      if (ddb) { const dd = ddb.closest('.dd'); const was = dd.classList.contains('open'); form.querySelectorAll('.dd.open').forEach(x => x.classList.remove('open')); dd.classList.toggle('open', !was); return; }
      const pk = ev.target.closest('[data-pick]');
      if (!pk) return;
      const kind = pk.dataset.pick;
      if (kind === 'bodyclear') { PH.body = null; p.bodyPhoto = null; p.aiBody = null; redraw(); return; }
      if (kind === 'eqdel') {
        const i = +pk.dataset.i, saved = p.equipPhotos || [];
        if (i < saved.length) saved.splice(i, 1); else PH.equip.splice(i - saved.length, 1);
        p.equipPhotos = saved; redraw(); return;
      }
      if (!AI.hasNative()) return toast('Photos work in the Android app');
      try {
        const img = JSON.parse(await AI.call('pickImage', pk.dataset.cam === '1' ? 'camera' : 'gallery'));
        if (kind === 'body') PH.body = img; else PH.equip.push(img);
        redraw();
      } catch (e) { if (e.message !== 'cancelled') toast(e.message); }
    });
    form.addEventListener('change', ev => {
      const t = ev.target;
      if (t.name === 'sex' || t.name === 'targetMonths' || t.name === 'pace') redraw();
      if (t.name === 'trainWhere') root.querySelector('#homebox').classList.toggle('hide', t.value === 'gym');
      if (t.name && t.name.startsWith('inj_')) {
        const inj = {}; INJURIES.forEach(([k]) => inj[k] = !!form.querySelector(`[name=inj_${k}]`).checked);
        root.querySelector('#injdd .dd-btn span').textContent = injuryLabel(inj);
      }
    });
    // Re-render the form keeping what's been typed so far.
    function redraw() {
      const draft = readProfile(form, p, true);
      Object.assign(p, draft);
      const first = !!form.querySelector('[name=key]');
      const key = first ? form.querySelector('[name=key]').value : '', prov = first ? form.querySelector('[name=provider]').value : '';
      const y = root.scrollTop || window.scrollY;
      form.outerHTML = profileForm(p, first);
      if (first) { root.querySelector('[name=key]').value = key; root.querySelector('[name=provider]').value = prov; }
      bindProfileForm(root, p);
      if (root.scrollTop !== undefined) root.scrollTop = y; window.scrollTo(0, y);
    }
    form.onsubmit = ev => { ev.preventDefault(); submitProfile(form, p); };
  }

  function readProfile(form, old, partial) {
    const f = new FormData(form), g = k => f.get(k);
    const p = Object.assign({}, old || {});
    p.name = (g('name') || '').trim(); p.sex = g('sex'); p.age = +g('age'); p.heightCm = +g('heightCm'); p.weightKg = +g('weightKg');
    p.bodyType = g('bodyType') || ''; p.bodyFat = +g('bodyFat') || null; p.activity = g('activity');
    p.targetWeightKg = +g('targetWeightKg'); p.pace = g('pace'); p.targetBody = g('targetBody') || '';
    p.trainWhere = g('trainWhere') || '';
    const months = +g('targetMonths') || null;
    if (months !== (old && old.targetMonths || null) || (months && !p.targetDate)) {
      p.targetMonths = months;
      if (months) { const d = new Date(); d.setMonth(d.getMonth() + months); p.targetDate = E.dateKey(d); } else p.targetDate = null;
    }
    p.trainDays = +g('trainDays'); p.sessionMin = +g('sessionMin');
    const eq = { bodyweight: true, gym: p.trainWhere === 'gym' || p.trainWhere === 'both' };
    const home = p.trainWhere === 'home' || p.trainWhere === 'both';
    HOME_EQ.forEach(([k]) => eq[k] = home && !!g('eq_' + k));
    eq.kbWeights = g('kbWeights') || ''; eq.dbWeights = g('dbWeights') || '';
    if (old && old.equipment && old.equipment.other) eq.other = old.equipment.other;
    p.equipment = eq;
    p.injuries = {}; INJURIES.forEach(([k]) => p.injuries[k] = !!g('inj_' + k));
    p.injuryNotes = g('injuryNotes') || '';
    if (!partial) {
      if (!p.startWeightKg) p.startWeightKg = p.weightKg;
      if (!p.startDate) p.startDate = today();
    }
    return p;
  }

  async function submitProfile(form, draft) {
    const first = !!form.querySelector('[name=key]');
    const p = readProfile(form, draft);
    if (!p.age || p.age < 13 || p.heightCm < 120 || p.weightKg < 30) return toast('Please check age, height and weight');
    if (!p.targetWeightKg) return toast('Please enter your target weight');
    if (!p.bodyType && !PH.body && !p.bodyPhoto) return toast('Pick your current body type or upload a photo');
    if (!p.targetBody) return toast('Pick the body you want');
    if (!p.trainWhere) return toast('Choose gym, home or both');
    if (first) {
      const f = new FormData(form);
      DB.settings.provider = f.get('provider'); DB.settings.key = (f.get('key') || '').trim();
    }
    const found = [];
    if ((PH.body || PH.equip.length) && DB.settings.key) {
      busy(true, 'Reading your photos…');
      try {
        if (PH.body) {
          const r = await AI.analyzeBody(DB.settings, p, { b64: PH.body.b64, mime: 'image/jpeg' });
          p.aiBody = r;
          if (r.type && !p.bodyType) p.bodyType = r.type;
          if (r.bf && !p.bodyFat) p.bodyFat = r.bf;
          found.push(`Body: ${(window.Bodies.TYPES[r.type] || {}).label || '?'}${r.bf ? ', ~' + r.bf + '% body fat' : ''}.`);
        }
        if (PH.equip.length && (p.trainWhere === 'home' || p.trainWhere === 'both')) {
          const r = await AI.analyzeEquipment(DB.settings, PH.equip.map(x => ({ b64: x.b64, mime: 'image/jpeg' })));
          HOME_EQ.forEach(([k]) => { if (r[k] === true) p.equipment[k] = true; });
          if (r.kb_weights && !p.equipment.kbWeights) p.equipment.kbWeights = r.kb_weights;
          if (r.db_weights && !p.equipment.dbWeights) p.equipment.dbWeights = r.db_weights;
          if (r.other && r.other.length) p.equipment.other = r.other;
          p.aiEquip = r.summary || 'Equipment identified from your photos.';
          found.push('Equipment: ' + p.aiEquip);
        }
      } catch (e) { toast('Photo check failed: ' + e.message); }
      busy(false);
    } else if (PH.body || PH.equip.length) {
      found.push('Your photos are saved. Add an AI key in Me → AI settings, then open Edit profile and tap Save to have them read.');
    }
    if (PH.body) p.bodyPhoto = 'data:image/jpeg;base64,' + PH.body.thumb;
    p.equipPhotos = (p.equipPhotos || []).concat(PH.equip.map(x => 'data:image/jpeg;base64,' + x.thumb)).slice(-8);
    if (!p.bodyType) p.bodyType = 'average';
    PH = { body: null, equip: [] };
    DB.profile = p;
    if (first) {
      const d = DB.days[today()] = DB.days[today()] || { meals: [], water: 0 };
      d.weight = p.weightKg;
      save(); $('#nav').style.display = ''; showPlanIntro(found);
    } else {
      recomputeToday(); const d = DB.days[today()]; if (d && d.workout && !d.workout.completed && d.workout.source === 'plan') planWorkout(today());
      save(); closeSheet(); render(); toast(found.length ? found.join(' ') : 'Profile saved, plan updated');
    }
  }

  function onboarding() {
    $('#nav').style.display = 'none';
    const draft = {};
    app().innerHTML = profileForm(draft, true);
    bindProfileForm(app(), draft);
  }

  function showPlanIntro(found) {
    const bt = E.baseTargets(DB.profile), wk = E.weeksToGoal(DB.profile);
    TAB = 'today'; render();
    sheet(`<h3>Your plan is ready 🎉</h3>${(found || []).length ? `<p class="small aiinfo">🤖 ${found.map(esc).join('<br>')}</p>` : ''}<div class="kv"><span>Goal</span><b>${bt.goal === 'lose' ? 'Fat loss' : bt.goal === 'gain' ? 'Lean muscle gain' : 'Recomposition'} → ${esc((window.Bodies.TYPES[DB.profile.targetBody] || {}).label || '')}</b><span>Calories</span><b>${fmt(bt.kcal)} kcal/day</b><span>Protein</span><b>${bt.protein} g</b><span>Carbs / Fat</span><b>${bt.carbs} / ${bt.fat} g</b><span>Fibre</span><b>${bt.fiber} g</b><span>Water</span><b>${(bt.water / 1000).toFixed(1)} L</b><span>Steps</span><b>${fmt(bt.steps)}/day</b><span>Training</span><b>${DB.profile.trainDays}×/week ${({ gym: 'at the gym', home: 'at home', both: 'at gym & home' })[DB.profile.trainWhere] || ''}, ${E.splitFor(DB.profile.trainDays).join(' / ')}</b><span>Time to goal</span><b>${wk ? '~' + wk + ' weeks' : 'Maintain & recomp'}</b></div>${bt.deadline ? `<p class="small aiinfo">${esc(deadlineText(DB.profile))}</p>` : ''}<p class="muted small">Next: open the Food tab once to set your diet preferences. Then log every meal (a photo is easiest), drink water and carry your phone for steps. Each morning the app adjusts targets from yesterday.</p><button class="primary" data-act="closeSheet">Let's go</button>`);
  }

  function editProfile() {
    PH = { body: null, equip: [] };
    const draft = JSON.parse(JSON.stringify(DB.profile));
    sheet(profileForm(draft, false), s => bindProfileForm(s.querySelector('.sheet-body'), draft));
  }

  function foodPrefs() {
    const p = DB.profile;
    const opt = (val, list) => list.map(([v, l]) => `<option value="${v}" ${String(val) === String(v) ? 'selected' : ''}>${l}</option>`).join('');
    sheet(`<h3>Food preferences</h3><p class="muted small">Used to read your meal photos correctly and for coach suggestions.</p>
      <label>Diet</label><select id="fdiet">${opt(p.diet || 'nonveg', [['veg', 'Vegetarian'], ['egg', 'Eggetarian'], ['nonveg', 'Non-veg'], ['vegan', 'Vegan'], ['jain', 'Jain']])}</select>
      <label>Cuisine you mostly eat</label><input id="fcui" value="${esc(p.cuisine || 'Indian')}" placeholder="e.g. North Indian, South Indian, Bengali">
      <label>Allergies / foods you avoid</label><input id="fall" value="${esc(p.allergies || '')}" placeholder="e.g. peanuts, lactose">
      <label>Meals per day</label><select id="fmeals">${opt(p.mealsPerDay || 4, [[3, '3'], [4, '4 (incl. a snack)'], [5, '5'], [6, '6']])}</select>
      <button class="primary" id="fsave">Save</button>`, s => {
      s.querySelector('#fsave').onclick = () => {
        p.diet = s.querySelector('#fdiet').value; p.cuisine = s.querySelector('#fcui').value || 'Indian';
        p.allergies = s.querySelector('#fall').value; p.mealsPerDay = +s.querySelector('#fmeals').value; p.foodSet = true;
        save(); closeSheet(); render(); toast('Food preferences saved');
      };
    });
  }
  function aiSettings() {
    const st = DB.settings;
    sheet(`<h3>AI settings</h3><p class="muted small">Your key is stored only on this phone and sent only to the provider you choose.</p><label>Provider</label><select id="ap"><option value="gemini" ${st.provider !== 'claude' ? 'selected' : ''}>Google Gemini</option><option value="claude" ${st.provider === 'claude' ? 'selected' : ''}>Anthropic Claude</option></select><label>API key</label><input id="ak" type="password" autocomplete="off" value="${esc(st.key)}"><label>Model (leave blank for default)</label><input id="am" value="${esc(st.model || '')}" placeholder="gemini-flash-latest / claude-sonnet-5-5"><small class="muted">Gemini key: aistudio.google.com → Get API key. Claude key: console.anthropic.com → API keys.</small><button class="primary" id="as">Save</button><button class="ghost" id="at">Test connection</button>`, s => {
      const read = () => ({ provider: s.querySelector('#ap').value, key: s.querySelector('#ak').value.trim(), model: s.querySelector('#am').value.trim() });
      s.querySelector('#as').onclick = () => { DB.settings = read(); save(); closeSheet(); render(); toast('Saved'); };
      s.querySelector('#at').onclick = async () => {
        busy(true, 'Testing…');
        try { const r = await AI.ask(read(), { system: 'Reply with one short sentence.', text: 'Say hello to a gym-goer.' }); toast('✅ ' + r.slice(0, 80)); }
        catch (e) { toast('❌ ' + e.message); }
        busy(false);
      };
    });
  }

  async function backup() {
    const name = 'gymcoach-backup-' + today() + '.json';
    const data = JSON.stringify(Object.assign({}, DB, { settings: Object.assign({}, DB.settings, { key: '' }) }));
    if (AI.hasNative()) { try { await AI.call('saveFile', name, data); toast('Saved to Downloads/' + name); } catch (e) { toast(e.message); } }
    else { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type: 'application/json' })); a.download = name; a.click(); }
  }
  async function restore() {
    if (!AI.hasNative()) return toast('Available in the Android app');
    try {
      const txt = await AI.call('openFile');
      const d = JSON.parse(txt);
      if (!d.profile || !d.days) throw new Error('Not a GymCoach backup');
      if (!confirm('Replace all current data with this backup?')) return;
      const key = DB.settings.key; DB = d; DB.settings.key = DB.settings.key || key; load2(); save(); render(); toast('Backup restored');
    } catch (e) { if (e.message !== 'cancelled') toast(e.message); }
  }
  function load2() { DB.state = DB.state || { rotation: 0 }; DB.exLog = DB.exLog || {}; DB.recentFoods = DB.recentFoods || []; DB.chat = DB.chat || []; }

  // ---------------- render & events ----------------
  function render() {
    if (!DB.profile) return onboarding();
    refreshSteps();
    const v = { today: renderToday, food: renderFood, train: renderTrain, walk: renderWalk, me: renderMe }[TAB]();
    app().innerHTML = v;
    document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('on', b.dataset.tab === TAB));
    save();
  }

  const ACTIONS = {
    tab: el => go(el.dataset.tab),
    day: el => { const n = +el.dataset.n; const k = E.addDays(VIEW, n); if (k > today()) return; syncSetInputs(); VIEW = k; render(); },
    water: el => { const d = ensureDay(VIEW); d.water = Math.max(0, (d.water || 0) + +el.dataset.n); save(); render(); },
    photo: el => photoMeal(el.dataset.cam === '1'),
    describe: () => describeMeal(),
    manual: () => editMeal({ type: guessMeal(), items: [blankItem()] }, -1),
    recent: () => recentFoods(),
    editMeal: el => editMeal(ensureDay(VIEW).meals[+el.dataset.i], +el.dataset.i),
    body: () => logBody(),
    set: el => {
      syncSetInputs();
      const x = ensureDay(VIEW).workout.exercises[+el.dataset.e]; const s = +el.dataset.s;
      x.done[s] = !x.done[s]; save(); render();
      if (x.done[s] && x.rest) restTimer(x.rest);
    },
    complete: () => completeWorkout(),
    skipWk: () => { const w = ensureDay(VIEW).workout; w.skipped = true; save(); render(); toast("Skipped. It moves to tomorrow."); },
    undoWk: () => { const w = ensureDay(VIEW).workout; w.completed = false; if (w.rotationCounted) { DB.state.rotation = Math.max(0, DB.state.rotation - 1); w.rotationCounted = false; } save(); render(); },
    changeWk: () => changeWorkout(),
    stepPerm: () => { try { window.Native.requestStepPermission(); } catch (e) { } },
    addSteps: el => {
      const d = ensureDay(VIEW); let n = el.dataset.n;
      if (n === 'reset') d.stepsManual = 0;
      else { if (n === 'custom') { n = prompt('Steps to add'); if (!n) return; } d.stepsManual = (d.stepsManual || 0) + (+n || 0); }
      save(); render();
    },
    ask: () => askCoach(),
    editProfile: () => editProfile(),
    foodPrefs: () => foodPrefs(),
    aiSettings: () => aiSettings(),
    backup: () => backup(),
    restore: () => restore(),
    reset: () => { if (confirm('Delete ALL data and start over?') && confirm('Really? This cannot be undone.')) { localStorage.removeItem(STORE); load(); render(); } },
    closeSheet: () => closeSheet()
  };

  let timerInt;
  function restTimer(sec) {
    const t = $('#timer'); let left = sec; clearInterval(timerInt);
    const tick = () => { t.innerHTML = `⏱ Rest <b>${left}s</b> <button data-act="stopTimer">✕</button>`; if (left-- <= 0) { clearInterval(timerInt); t.classList.remove('show'); try { window.Native && window.Native.vibrate && window.Native.vibrate(); } catch (e) { } } };
    t.classList.add('show'); tick(); timerInt = setInterval(tick, 1000);
  }
  ACTIONS.stopTimer = () => { clearInterval(timerInt); $('#timer').classList.remove('show'); };

  document.addEventListener('click', ev => {
    const el = ev.target.closest('[data-act]');
    if (!el) return;
    const fn = ACTIONS[el.dataset.act];
    if (fn) { ev.preventDefault(); fn(el); }
  });
  document.addEventListener('change', ev => { if (ev.target.matches('[data-log]')) { syncSetInputs(); save(); } });
  document.addEventListener('keydown', ev => { if (ev.key === 'Enter' && ev.target.id === 'cq') askCoach(); });

  // Called by native when app resumes or steps update
  window.onNativeResume = function () {
    refreshSteps();
    if (VIEW !== today() && TAB === 'today') VIEW = today();
    if (DB.profile && !$('#sheet').classList.contains('show') && !document.activeElement.matches('input,textarea')) render();
  };

  load();
  refreshSteps();
  if (DB.profile) { ensureDay(today()); }
  render();
})();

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
    try { scheduleBackup(); } catch (e) { }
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

  // ---------------- shared visual helpers ----------------
  const WD = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
  function weekStart(key) { const d = new Date(key + 'T12:00'); const dow = (d.getDay() + 6) % 7; return E.addDays(key, -dow); }
  function isActive(k) {
    const d = DB.days[k]; if (!d) return false;
    const w = d.workout, t = d.targets;
    return !!(w && w.completed && w.type !== 'rest') || (t && stepsForDay(k) >= t.steps * 0.9);
  }


  // ---------------- line icons ----------------
  const ICON = {
    home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
    food: '<path d="M7 3v8M4.5 3v5a2.5 2.5 0 0 0 5 0V3M7 11v10M17 21V3c-2.5 1.5-3.5 4-3.5 7.5V13h3.5"/>',
    train: '<path d="M6.5 6.5v11M17.5 6.5v11M3.5 9v6M20.5 9v6M6.5 12h11"/>',
    walk: '<path d="M8 3c1.7 0 2.5 1.8 2.5 4S9.6 12 8 12 5.5 9.2 5.5 7 6.3 3 8 3zM6 14.5h4v2a2 2 0 0 1-4 0zM16 7c1.7 0 2.5 1.8 2.5 4s-.9 5-2.5 5-2.5-2.8-2.5-5S14.3 7 16 7zM14 18.5h4v.5a2 2 0 0 1-4 0z"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>',
    flame: '<path d="M12 3c1 3.5 5 5.5 5 10a5 5 0 0 1-10 0c0-2.5 1.2-4 2.5-5 .2 1.8 1 2.8 2.2 3.2C11 9 11 6 12 3z"/>',
    bolt: '<path d="M13 2 4.5 13.5H11L10 22l8.5-11.5H12z"/>',
    drop: '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>',
    leaf: '<path d="M5 20c0-8 5-15 15-15 0 10-6 15-14 15M5 20l8-8"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    plus: '<path d="M12 5v14M5 12h14"/>'
  };
  const ic = (n, cls) => `<svg class="ic ${cls || ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICON[n]}</svg>`;
  window.__ic = ic;

  // ---------------- AWARDS: pillars, streaks, super streak, freezes, XP & levels ----------------
  const PILLARS = [['train', 'train', 'Workout'], ['eat', 'leaf', 'Diet'], ['move', 'walk', 'Steps'], ['water', 'drop', 'Water']];
  const TIERS = [[3, 'Bronze', '🥉', '#c58b5c'], [7, 'Silver', '🥈', '#c9ced6'], [14, 'Gold', '🥇', '#e3c27a'], [30, 'Platinum', '💠', '#b9d6de'], [60, 'Diamond', '💎', '#bcb5f2'], [100, 'Legend', '👑', '#e3a077']];
  const LEVELS = [[0, 'Beginner'], [150, 'Rookie'], [400, 'Regular'], [800, 'Committed'], [1400, 'Athlete'], [2200, 'Warrior'], [3300, 'Beast'], [4700, 'Elite'], [6500, 'Champion'], [9000, 'Legend']];
  function tierOf(n) { let t = null; TIERS.forEach(x => { if (n >= x[0]) t = x; }); return t; }
  function nextTier(n) { return TIERS.find(x => n < x[0]) || null; }

  // Which of the 4 daily goals are done on day k.
  function pillars(k) {
    const d = DB.days[k];
    const r = { train: false, eat: false, move: false, water: false, detail: {} };
    if (!d || !d.targets) return r;
    const t = d.targets, e = E.dayTotals(d), steps = stepsForDay(k), w = d.workout;
    // Workout: done, or a planned rest / recovery day that wasn't skipped
    r.train = !!(w && (w.completed || ((w.type === 'rest' || w.type === 'mobility' || w.type === 'cardio') && w.source === 'plan' && !w.skipped && (w.completed || steps >= t.steps * 0.8 || w.type === 'rest'))));
    // Diet: at least 2 meals logged, calories within ±10% and protein ≥ 90%
    r.eat = (d.meals || []).length >= 2 && e.kcal >= t.kcal * 0.9 && e.kcal <= t.kcal * 1.1 && e.protein >= t.protein * 0.9;
    r.move = steps >= t.steps;
    r.water = (d.water || 0) >= t.water;
    r.detail = { kcal: [e.kcal, t.kcal], protein: [e.protein, t.protein], steps: [steps, t.steps], water: [d.water || 0, t.water], workout: w };
    r.all = r.train && r.eat && r.move && r.water;
    r.count = [r.train, r.eat, r.move, r.water].filter(Boolean).length;
    return r;
  }

  let AW_CACHE = null;
  function awards() {
    if (AW_CACHE) return AW_CACHE;
    const start = (DB.profile && DB.profile.startDate) || today();
    const t = today();
    const run = { train: 0, eat: 0, move: 0, water: 0 }, best = { train: 0, eat: 0, move: 0, water: 0 };
    let sup = 0, supBest = 0, freezes = 0, frozen = [], perfect = 0, xp = 0, perfectWeeks = 0, weekPerfect = 0;
    const days = [];
    for (let k = start; k <= t; k = E.addDays(k, 1)) {
      const p = pillars(k), isToday = k === t;
      PILLARS.forEach(([key]) => {
        if (p[key]) { run[key]++; best[key] = Math.max(best[key], run[key]); }
        else if (!isToday) run[key] = 0;
      });
      const mult = sup >= 30 ? 2 : sup >= 14 ? 1.5 : sup >= 7 ? 1.2 : 1;
      xp += Math.round((p.count * 10 + (p.all ? 20 : 0)) * mult);
      let state = 'miss';
      if (p.all) {
        sup++; perfect++; state = 'perfect';
        if (sup % 7 === 0 && freezes < 2) freezes++;
        supBest = Math.max(supBest, sup);
      } else if (!isToday) {
        if (sup > 0 && freezes > 0) { freezes--; frozen.push(k); state = 'frozen'; }
        else sup = 0;
      } else state = 'today';
      // Perfect week = Mon–Sun with 7 perfect days
      const dow = (new Date(k + 'T12:00').getDay() + 6) % 7;
      if (dow === 0) weekPerfect = 0;
      if (p.all) weekPerfect++;
      if (dow === 6 && weekPerfect === 7) perfectWeeks++;
      days.push({ k, state, count: p.count });
    }
    let lvl = 0; LEVELS.forEach((L, i) => { if (xp >= L[0]) lvl = i; });
    const next = LEVELS[lvl + 1];
    AW_CACHE = { run, best, sup, supBest, freezes, frozen, perfect, xp, lvl, lvlName: LEVELS[lvl][1], lvlFrom: LEVELS[lvl][0], lvlTo: next ? next[0] : null, nextName: next ? next[1] : null, perfectWeeks, days, today: pillars(t) };
    return AW_CACHE;
  }
  function streak() { return awards().sup; }

  function superChip() {
    const a = awards(), tr = tierOf(a.sup);
    return `<button class="streak super ${a.sup ? '' : 'off'}" data-act="awardsSheet" style="${tr ? `border-color:${tr[3]}` : ''}">${__ic('bolt', 'fillic')}<b style="${tr ? `color:${tr[3]}` : ''}">${a.sup}</b>${a.freezes ? `<i>🧊${a.freezes}</i>` : ''}</button>`;
  }

  function goalsCard(k) {
    const p = pillars(k), a = awards(), isToday = k === today();
    const label = { train: x => x.workout ? (x.workout.completed ? 'Done' : x.workout.type === 'rest' ? 'Rest day' : p.train ? 'Walk done' : x.workout.type === 'cardio' ? 'Walk to do' : 'To do') : '—', eat: x => `${fmt(x.kcal[0])}/${fmt(x.kcal[1])} · P ${Math.round(x.protein[0])}/${x.protein[1]}g`, move: x => `${fmt(x.steps[0])}/${fmt(x.steps[1])}`, water: x => `${(x.water[0] / 1000).toFixed(1)}/${(x.water[1] / 1000).toFixed(1)} L` };
    const go = { train: 'train', eat: 'food', move: 'walk', water: 'today' };
    return `<div class="card goals ${p.all ? 'perfect' : ''}"><div class="sec-h">${p.all ? '⚡ PERFECT DAY' : (isToday ? "TODAY'S GOALS" : 'GOALS')} <span>${p.count}/4</span></div>
      <div class="pillars">${PILLARS.map(([key, ic, l]) => `<div class="pl ${p[key] ? 'ok' : ''}" data-act="tab" data-tab="${go[key]}"><div class="pl-ic">${p[key] ? __ic('check') : __ic(ic)}</div><b>${l}</b><small>${p.detail.kcal ? label[key](p.detail) : '—'}</small><em>${__ic('flame')}${a.run[key]}</em></div>`).join('')}</div>
      ${p.all ? `<p class="small pmsg">All 4 goals done, so your super streak is now <b>${a.sup} day${a.sup === 1 ? '' : 's'}</b>.</p>` : isToday ? `<p class="small muted pmsg">Hit all 4 for a <b>Perfect Day</b> ⚡ and grow your super streak${a.sup ? ` (now ${a.sup})` : ''}.</p>` : ''}</div>`;
  }

  function awardsCard() {
    const a = awards(), tr = tierOf(a.supBest), nt = nextTier(a.sup);
    const lvlPct = a.lvlTo ? (a.xp - a.lvlFrom) / (a.lvlTo - a.lvlFrom) * 100 : 100;
    return `<div class="card awards" data-act="awardsSheet"><div class="sec-h">AWARDS <span>See all ›</span></div>
      <div class="lvl"><div class="lvl-n">${a.lvl + 1}</div><div class="lvl-r"><b>Level ${a.lvl + 1} · ${a.lvlName}</b><div class="track"><div class="fill" style="width:${lvlPct}%;background:linear-gradient(90deg,var(--act),var(--gold))"></div></div><small>${fmt(a.xp)} XP${a.lvlTo ? ` · ${fmt(a.lvlTo - a.xp)} to ${a.nextName}` : ' · max level'}</small></div></div>
      <div class="aw-row"><div><span>⚡</span><b>${a.sup}</b><small>Super streak</small></div><div><span>${tr ? tr[2] : '🏅'}</span><b>${a.supBest}</b><small>Best${tr ? ' · ' + tr[1] : ''}</small></div><div><span>🧊</span><b>${a.freezes}</b><small>Freezes</small></div><div><span>🌟</span><b>${a.perfect}</b><small>Perfect days</small></div></div>
      ${nt ? `<small class="muted">${nt[0] - a.sup} more perfect day${nt[0] - a.sup === 1 ? '' : 's'} for ${nt[2]} ${nt[1]}</small>` : ''}</div>`;
  }

  function awardsSheet() {
    const a = awards(), nt = nextTier(a.sup), bs = badges();
    const last28 = a.days.slice(-28);
    sheet(`<div class="aws"><div class="aws-hero"><div class="bolt">⚡</div><b>${a.sup}</b><small>day super streak</small>${nt ? `<div class="track"><div class="fill" style="width:${a.sup / nt[0] * 100}%;background:${nt[3]}"></div></div><small>${nt[0] - a.sup} to ${nt[2]} ${nt[1]}</small>` : '<small>👑 Legend status</small>'}</div>
      <div class="sec-h">STREAK TIERS</div><div class="tiers">${TIERS.map(x => `<div class="tier ${a.supBest >= x[0] ? 'ok' : ''}" style="--tc:${x[3]}"><span>${x[2]}</span><b>${x[1]}</b><small>${x[0]} days</small></div>`).join('')}</div>
      <div class="sec-h">LAST 4 WEEKS</div><div class="pgrid">${last28.map(d => `<i class="${d.state}" title="${d.k}">${d.state === 'frozen' ? '🧊' : d.state === 'perfect' ? '⚡' : ''}</i>`).join('')}</div>
      <div class="sec-h">GOAL STREAKS <span>current · best</span></div><div class="gstreaks">${PILLARS.map(([k, icn, l]) => `<div><span>${__ic(icn)}</span><b>${a.run[k]}</b><small>${l} · best ${a.best[k]}</small></div>`).join('')}</div>
      <div class="aw-row"><div><span>🏆</span><b>${a.perfectWeeks}</b><small>Perfect weeks</small></div><div><span>🧊</span><b>${a.freezes}/2</b><small>Streak freezes</small></div><div><span>⭐</span><b>${fmt(a.xp)}</b><small>Total XP</small></div></div>
      <div class="sec-h">BADGES <span>${bs.filter(b => b[2]).length}/${bs.length}</span></div><div class="badges">${bs.map(([i, l, ok]) => `<div class="bd ${ok ? 'ok' : ''}"><span>${i}</span><small>${l}</small></div>`).join('')}</div>
      <div class="howto"><b>How it works</b><small>⚡ <b>Perfect Day</b>: workout (or planned rest) + diet on target (±10% calories, 90% protein) + step goal + water goal.</small><small>🔥 Each goal has its own streak too, so you can keep your steps streak even on a bad food day.</small><small>🧊 Every 7 perfect days in a row earns a <b>streak freeze</b> (max 2). It saves your super streak automatically on a missed day.</small><small>⭐ XP: +10 per goal, +20 for a perfect day. A longer super streak multiplies it: 7+ days ×1.2, 14+ ×1.5, 30+ ×2.</small></div>
      <button class="primary" data-act="closeSheet">Close</button></div>`);
  }

  function maybeCelebrate() {
    const k = today(); DB.state.celebrated = DB.state.celebrated || {};
    if (DB.state.celebrated[k] || $('#sheet').classList.contains('show')) return;
    const p = pillars(k); if (!p.all) return;
    DB.state.celebrated[k] = true; save();
    const a = awards(), tr = tierOf(a.sup), newTier = tr && tr[0] === a.sup;
    sheet(`<div class="celebrate"><div class="confetti">${Array.from({ length: 40 }, (_, i) => `<i style="left:${(i * 37) % 100}%;animation-delay:${(i % 10) * 0.12}s;background:${['var(--acc)', 'var(--act)', 'var(--gold)', 'var(--p)', 'var(--f)'][i % 5]}"></i>`).join('')}</div>
      <div class="cbig">${newTier ? tr[2] : '⚡'}</div><small>${newTier ? tr[1].toUpperCase() + ' STREAK UNLOCKED' : 'PERFECT DAY'}</small><h2>${a.sup} day super streak!</h2>
      <p class="muted">Workout ✓ Diet ✓ Steps ✓ Water ✓<br>+${Math.round(60 * (a.sup >= 30 ? 2 : a.sup >= 14 ? 1.5 : a.sup >= 7 ? 1.2 : 1))} XP${a.sup % 7 === 0 && a.freezes ? ' · 🧊 streak freeze earned' : ''}</p>
      <button class="primary" data-act="closeSheet">Keep it going 💪</button></div>`);
    if (window.Native && window.Native.vibrate) try { window.Native.vibrate(); } catch (e) { }
  }

  function weekNav() {
    const ws = weekStart(VIEW), t = today();
    const m = new Date(VIEW + 'T12:00').toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
    let h = `<div class="wnav"><div class="wnav-h"><button class="icon sm" data-act="week" data-n="-7">‹</button><b>${m}</b><button class="icon sm" data-act="week" data-n="7" ${E.addDays(ws, 7) > t ? 'disabled' : ''}>›</button></div><div class="wdays">`;
    for (let i = 0; i < 7; i++) {
      const k = E.addDays(ws, i), fut = k > t, d = DB.days[k];
      let pct = 0;
      const perfectDay = !fut && pillars(k).all;
      if (d && d.targets && !fut) { const e = E.dayTotals(d); pct = perfectDay ? 1 : dayScore(d, e, stepsForDay(k)) / 100; }
      const r = 15, c = 2 * Math.PI * r;
      h += `<button class="wday ${k === VIEW ? 'sel' : ''} ${fut ? 'fut' : ''}" data-act="pick" data-k="${k}" ${fut ? 'disabled' : ''}><small>${WD[i]}</small>
        <svg viewBox="0 0 36 36"><circle cx="18" cy="18" r="${r}" stroke="var(--line)" stroke-width="3" fill="none"/>${pct ? `<circle cx="18" cy="18" r="${r}" stroke="${perfectDay ? 'var(--gold)' : 'var(--acc)'}" stroke-width="3" fill="none" stroke-linecap="round" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - Math.min(1, pct))}" transform="rotate(-90 18 18)"/>` : ''}<text x="18" y="22.5" text-anchor="middle">${+k.slice(8)}</text></svg>${perfectDay ? '<i class="bolt">⚡</i>' : isActive(k) ? '<i class="dot"></i>' : ''}</button>`;
    }
    return h + '</div></div>';
  }
  function tripleRing(rings, size) {
    // rings: [{v, max, color}], outermost first
    const sw = size * 0.085, gap = sw * 1.25;
    return `<svg class="tring" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${rings.map((g, i) => {
      const r = size / 2 - sw / 2 - i * gap - 2, c = 2 * Math.PI * r, f = Math.min(1, g.max ? g.v / g.max : 0);
      return `<circle cx="${size / 2}" cy="${size / 2}" r="${r}" stroke="${g.color}" stroke-opacity=".18" stroke-width="${sw}" fill="none"/><circle cx="${size / 2}" cy="${size / 2}" r="${r}" stroke="${g.color}" stroke-width="${sw}" fill="none" stroke-linecap="round" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - f)}" transform="rotate(-90 ${size / 2} ${size / 2})"/>`;
    }).join('')}</svg>`;
  }
  function miniRing(v, max, color, size) {
    const r = size / 2 - 4, c = 2 * Math.PI * r, f = Math.min(1, max ? v / max : 0);
    return `<svg width="${size}" height="${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" stroke="var(--line)" stroke-width="5" fill="none"/><circle cx="${size / 2}" cy="${size / 2}" r="${r}" stroke="${v > max * 1.1 ? 'var(--bad)' : color}" stroke-width="5" fill="none" stroke-linecap="round" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - f)}" transform="rotate(-90 ${size / 2} ${size / 2})"/></svg>`;
  }

  // Muscle map (front + back) — which muscles a workout hits.
  const PAT_MUSCLES = {
    squat: [['quads', 'glutes'], ['abs', 'hamstrings']], hinge: [['hamstrings', 'glutes', 'lowerback'], ['back', 'forearms']],
    lunge: [['quads', 'glutes'], ['hamstrings', 'calves']], push_h: [['chest', 'triceps'], ['shoulders']], push_v: [['shoulders', 'triceps'], ['traps', 'abs']],
    pull_h: [['back', 'biceps'], ['traps', 'forearms']], pull_v: [['back', 'biceps'], ['forearms']], core: [['abs', 'obliques'], ['lowerback']],
    carry: [['forearms', 'traps'], ['abs', 'obliques']], cond: [['quads', 'glutes', 'shoulders'], ['abs', 'hamstrings']], arms: [['biceps', 'triceps'], ['forearms']],
    calf: [['calves'], []], mobility: [[], []], cardio: [['quads', 'calves'], ['glutes', 'hamstrings']]
  };
  const TYPE_MUSCLES = { full: 'squat hinge push_h pull_h core', upper: 'push_h pull_h push_v arms', lower: 'squat hinge lunge calf core', push: 'push_h push_v arms', pull: 'pull_h pull_v arms', legs: 'squat hinge lunge calf', cond: 'cond core', cardio: 'cardio' };
  function musclesOf(w) {
    const prim = {}, sec = {};
    if (!w || !w.exercises) return { prim, sec };
    let pats = w.exercises.map(x => x.pat);
    if (pats.every(p => p === 'ai')) pats = (TYPE_MUSCLES[w.type] || TYPE_MUSCLES.full).split(' ');
    pats.forEach(p => { const m = PAT_MUSCLES[p]; if (!m) return; m[0].forEach(x => prim[x] = (prim[x] || 0) + 1); m[1].forEach(x => sec[x] = (sec[x] || 0) + 1); });
    return { prim, sec };
  }
  function muscleMap(heat, size) {
    // heat: {muscle: 0..1}
    const col = m => { const v = heat[m] || 0; return v ? `fill="var(--act)" fill-opacity="${(0.35 + v * 0.65).toFixed(2)}"` : 'fill="var(--muscle-off)"'; };
    const pair = (m, x1, x2, y, rx, ry) => `<ellipse cx="${x1}" cy="${y}" rx="${rx}" ry="${ry}" ${col(m)}/><ellipse cx="${x2}" cy="${y}" rx="${rx}" ry="${ry}" ${col(m)}/>`;
    const base = `<circle cx="40" cy="13" r="8" fill="var(--muscle-off)"/><rect x="36" y="20" width="8" height="6" fill="var(--muscle-off)"/><rect x="31" y="74" width="18" height="9" rx="3" fill="var(--muscle-off)"/><circle cx="15.5" cy="78" r="2.8" fill="var(--muscle-off)"/><circle cx="64.5" cy="78" r="2.8" fill="var(--muscle-off)"/><ellipse cx="34" cy="150" rx="4.5" ry="2.2" fill="var(--muscle-off)"/><ellipse cx="46" cy="150" rx="4.5" ry="2.2" fill="var(--muscle-off)"/>`;
    const front = base + pair('shoulders', 25, 55, 33, 6, 5) + pair('chest', 34, 46, 40, 6.5, 5.5) + pair('biceps', 21, 59, 48, 3.6, 7.5) + pair('forearms', 18, 62, 66, 3.2, 8.5) +
      `<rect x="34" y="47" width="12" height="27" rx="4" ${col('abs')}/>` + pair('obliques', 30.5, 49.5, 59, 2.8, 10) + pair('quads', 34, 46, 99, 5.8, 16) + pair('calves', 34, 46, 133, 3.8, 12);
    const back = base + `<path d="M33,27 L47,27 L44,37 L36,37 Z" ${col('traps')}/>` + pair('shoulders', 25, 55, 33, 6, 5) + pair('back', 33, 47, 47, 7, 11) + pair('triceps', 21, 59, 48, 3.6, 7.5) + pair('forearms', 18, 62, 66, 3.2, 8.5) +
      `<rect x="35" y="58" width="10" height="15" rx="3" ${col('lowerback')}/>` + pair('glutes', 34, 46, 83, 6.5, 6.5) + pair('hamstrings', 34, 46, 103, 5.5, 13) + pair('calves', 34, 46, 131, 4.2, 10);
    return `<div class="mmap" style="height:${size}px"><svg viewBox="4 2 72 152">${front}</svg><svg viewBox="4 2 72 152">${back}</svg></div>`;
  }
  function heatOf(w) {
    const { prim, sec } = musclesOf(w), h = {};
    Object.keys(sec).forEach(k => h[k] = 0.25);
    Object.keys(prim).forEach(k => h[k] = Math.min(1, 0.6 + prim[k] * 0.2));
    return h;
  }
  function workoutStats(w) {
    let sets = 0, done = 0, vol = 0;
    (w.exercises || []).forEach(x => { sets += x.sets; (x.done || []).forEach(v => v && done++); (x.log || []).forEach(l => { if (l && l.kg && l.reps) vol += l.kg * l.reps; }); });
    const real = w.startedAt && w.completedAt ? Math.round((w.completedAt - w.startedAt) / 60000) : 0;
    const mins = real >= 5 ? Math.min(real, 240) : w.minutes; // under 5 min means start was tapped late, use the plan
    return { sets, done, vol: Math.round(vol), mins, kcal: Math.round(w.met * DB.profile.weightKg * mins / 60) };
  }

  // ---------------- TODAY ----------------
  function renderToday() {
    const d = ensureDay(VIEW), t = d.targets, e = E.dayTotals(d), p = DB.profile;
    const steps = stepsForDay(VIEW), wk = d.workout, st = streak();
    const left = t.kcal - e.kcal;
    const hour = new Date().getHours();
    const hello = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
    const dateLbl = new Date(VIEW + 'T12:00').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }).toUpperCase();
    let h = `<header class="top"><div class="avatar" data-act="tab" data-tab="me">${esc((p.name || 'U')[0].toUpperCase())}</div><div class="top-t"><small>${dateLbl}</small><b>${hello}${p.name ? ', ' + esc(p.name.split(' ')[0]) : ''}</b></div>${superChip()}</header>`;
    h += weekNav();
    h += goalsCard(VIEW);
    if (AI.hasNative() && window.Native.autoBackup && !DB.settings.backupFolder && DB.state.bkNagged !== today()) h += `<div class="card warn bkwarn"><span data-act="backupSheet">💾 <b>Protect your history.</b> Turn on auto-backup so reinstalling or a new phone doesn't wipe it. <u>Turn on</u></span><button class="x" data-act="dismissBk">✕</button></div>`;
    if (!DB.settings.key) h += `<div class="card warn" data-act="aiSettings">🔑 Add your AI key to log meals from photos. <u>Set up</u></div>`;
    // Activity rings
    const kcalPct = Math.round(e.kcal / t.kcal * 100), stepPct = Math.round(steps / t.steps * 100), protPct = Math.round(e.protein / t.protein * 100);
    h += `<div class="card rings"><div class="rings-l">${tripleRing([{ v: e.kcal, max: t.kcal, color: 'var(--acc)' }, { v: steps, max: t.steps, color: 'var(--act)' }, { v: e.protein, max: t.protein, color: 'var(--p)' }], 150)}</div>
      <div class="rings-r">
        <div class="rl" data-act="tab" data-tab="food"><i style="background:var(--acc)"></i><div><small>EAT</small><b>${fmt(e.kcal)}<span>/${fmt(t.kcal)} kcal</span></b><em>${left >= 0 ? fmt(left) + ' left' : fmt(-left) + ' over'}</em></div></div>
        <div class="rl" data-act="tab" data-tab="walk"><i style="background:var(--act)"></i><div><small>MOVE</small><b>${fmt(steps)}<span>/${fmt(t.steps)} steps</span></b><em>${stepPct}%</em></div></div>
        <div class="rl" data-act="tab" data-tab="food"><i style="background:var(--p)"></i><div><small>PROTEIN</small><b>${fmt(e.protein)}<span>/${t.protein} g</span></b><em>${protPct}%</em></div></div>
      </div></div>`;
    // Workout hero
    if (wk) h += workoutHero(wk, true);
    // Macros
    h += `<div class="card"><div class="sec-h">NUTRITION <span data-act="tab" data-tab="food">Details ›</span></div><div class="macros">
      ${[['Protein', e.protein, t.protein, 'var(--p)'], ['Carbs', e.carbs, t.carbs, 'var(--c)'], ['Fat', e.fat, t.fat, 'var(--f)'], ['Fibre', e.fiber, t.fiber, 'var(--fi)']].map(([l, v, m, c]) => `<div class="mac">${miniRing(v, m, c, 54)}<b>${fmt(v)}<span>/${fmt(m)}g</span></b><small>${l}</small></div>`).join('')}</div></div>`;
    // Water
    const glasses = Math.round(t.water / 250), filled = Math.floor((d.water || 0) / 250);
    h += `<div class="card"><div class="sec-h">WATER <span>${((d.water || 0) / 1000).toFixed(2)} / ${(t.water / 1000).toFixed(1)} L</span></div><div class="glasses">${Array.from({ length: glasses }, (_, i) => `<button class="glass ${i < filled ? 'on' : ''}" data-act="glass" data-i="${i}"><svg viewBox="0 0 24 30"><path d="M3,2 L21,2 L18.5,28 L5.5,28 Z" fill="${i < filled ? 'var(--w)' : 'none'}" fill-opacity=".85" stroke="${i < filled ? 'var(--w)' : 'var(--dim)'}" stroke-width="2" stroke-linejoin="round"/></svg></button>`).join('')}</div></div>`;
    // Coach
    const reasons = (d.reasons || []).concat((wk && wk.note) || []);
    if (reasons.length) h += `<div class="card coach"><div class="coach-h"><span class="cav">🤖</span><div><b>Coach</b><small>Adjusted for today</small></div></div><ul class="reasons">${reasons.map(r => `<li>${esc(r)}</li>`).join('')}</ul></div>`;
    // Today's meals strip
    if (d.meals.length) h += `<div class="sec-h out">MEALS <span data-act="tab" data-tab="food">All ›</span></div><div class="hscroll">${d.meals.map((m, i) => `<div class="mchip" data-act="editMeal" data-i="${i}">${m.thumb ? `<img src="${m.thumb}">` : '<div class="noimg">🍽️</div>'}<b>${fmt(m.items.reduce((a, x) => a + (+x.kcal || 0), 0))} kcal</b><small>${esc(m.name || m.type)}</small></div>`).join('')}</div>`;
    h += `<p class="foot">Workout and walking calories are already built into your plan, so you don't need to eat them back.</p>`;
    return h;
  }

  function workoutHero(wk, compact) {
    if (wk.type === 'rest') return `<div class="hero rest"><small>${compact ? "TODAY'S PLAN" : 'REST DAY'}</small><h2>Rest & recover</h2><p>Hit your step goal and sleep well tonight.</p></div>`;
    const ws = workoutStats(wk);
    const btn = wk.completed ? `<button class="hero-btn done" data-act="${compact ? 'tab' : 'summary'}" data-tab="train">✓ Completed${compact ? ' · View' : ' · Summary'}</button>`
      : wk.startedAt ? (compact ? `<button class="hero-btn" data-act="tab" data-tab="train">⏱ Continue workout</button>` : '')
      : compact ? `<button class="hero-btn" data-act="startWk">▶ Start workout</button>` : '';
    return `<div class="hero ${wk.completed ? 'isdone' : ''}" ${compact ? 'data-act="tab" data-tab="train"' : ''}><div class="hero-l"><small>${compact ? "TODAY'S WORKOUT" : (wk.source === 'ai' ? 'AI DESIGNED' : wk.source === 'custom' ? 'YOUR CHOICE' : 'PLANNED FOR YOU')}</small><h2>${esc(wk.title)}</h2>
      <div class="hstats"><div><b>${wk.minutes}</b><small>MIN</small></div><div><b>${wk.exercises.length}</b><small>EXERCISES</small></div><div><b>${ws.sets}</b><small>SETS</small></div><div><b>~${Math.round(wk.met * DB.profile.weightKg * wk.minutes / 60)}</b><small>KCAL</small></div></div>${btn}</div>
      <div class="hero-r">${muscleMap(heatOf(wk), compact ? 120 : 150)}</div></div>`;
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
  let NEXT_MEAL = null;
  function guessMeal() { if (NEXT_MEAL) return NEXT_MEAL; const h = new Date().getHours(); return h < 11 ? 'breakfast' : h < 16 ? 'lunch' : h < 19 ? 'snack' : 'dinner'; }

  function renderFood() {
    const d = ensureDay(VIEW), e = E.dayTotals(d), t = d.targets;
    const left = t.kcal - e.kcal;
    let h = `<header class="pg"><h1>Food</h1><button class="icon" data-act="foodPrefs">⚙️</button></header>` + weekNav();
    if (!DB.profile.foodSet) h += `<div class="card warn" data-act="foodPrefs">🍽️ Set your food preferences (veg / non-veg, cuisine, allergies) so meal photos are read correctly. <u>Set now</u></div>`;
    const pc = e.protein * 4, cc = e.carbs * 4, fc = e.fat * 9, tot = Math.max(1, pc + cc + fc);
    h += `<div class="card budget"><small>CALORIES REMAINING</small><div class="big2 ${left < 0 ? 'neg' : ''}">${fmt(Math.abs(left))}${left < 0 ? '<span> over</span>' : ''}</div>
      <div class="eq"><div><b>${fmt(t.kcal)}</b><small>Target</small></div><i>−</i><div><b>${fmt(e.kcal)}</b><small>Eaten</small></div><i>=</i><div><b>${fmt(left)}</b><small>Left</small></div></div>
      <div class="stack-bar">${e.kcal ? `<span style="width:${pc / tot * 100}%;background:var(--p)"></span><span style="width:${cc / tot * 100}%;background:var(--c)"></span><span style="width:${fc / tot * 100}%;background:var(--f)"></span>` : ''}</div>
      <div class="legend"><span><i style="background:var(--p)"></i>Protein ${Math.round(pc / tot * 100)}%</span><span><i style="background:var(--c)"></i>Carbs ${Math.round(cc / tot * 100)}%</span><span><i style="background:var(--f)"></i>Fat ${Math.round(fc / tot * 100)}%</span></div></div>`;
    h += `<div class="ntiles">${[['Protein', e.protein, t.protein, 'g', 'var(--p)'], ['Carbs', e.carbs, t.carbs, 'g', 'var(--c)'], ['Fat', e.fat, t.fat, 'g', 'var(--f)'], ['Fibre', e.fiber, t.fiber, 'g', 'var(--fi)'], ['Sugar', e.sugar, t.sugar, 'g', 'var(--su)', 1], ['Sodium', e.sodium, t.sodium, 'mg', 'var(--na)', 1]].map(([l, v, m, u, c, lim]) => {
      const over = lim ? v > m : v > m * 1.15;
      return `<div class="nt"><small>${l}${lim ? ' · max' : ''}</small><b>${fmt(v)}<span>/${fmt(m)}${u}</span></b><div class="track"><div class="fill" style="width:${Math.min(100, v / m * 100)}%;background:${over ? 'var(--bad)' : c}"></div></div></div>`;
    }).join('')}</div>`;
    const ICON = { breakfast: '☀️', lunch: '🍛', snack: '🍎', dinner: '🌙' };
    MEALS.forEach(mt => {
      const ms = d.meals.map((m, i) => ({ m, i })).filter(x => x.m.type === mt);
      const kc = ms.reduce((a, x) => a + x.m.items.reduce((b, it) => b + (+it.kcal || 0), 0), 0);
      h += `<div class="card mealsec"><div class="ms-h"><span class="ms-ic">${ICON[mt]}</span><div><b>${mt[0].toUpperCase() + mt.slice(1)}</b><small>${ms.length ? fmt(kc) + ' kcal' : 'Nothing logged yet'}</small></div><button class="addbtn" data-act="addFood" data-m="${mt}">＋</button></div>`;
      ms.forEach(({ m, i }) => {
        const s = m.items.reduce((a, it) => ({ k: a.k + (+it.kcal || 0), p: a.p + (+it.protein || 0), c: a.c + (+it.carbs || 0), f: a.f + (+it.fat || 0) }), { k: 0, p: 0, c: 0, f: 0 });
        h += `<div class="meal" data-act="editMeal" data-i="${i}">${m.thumb ? `<img src="${m.thumb}">` : '<div class="noimg">🍽️</div>'}<div class="meal-txt"><b>${esc(m.name || m.items.map(x => x.name).join(', '))}</b><small>${m.items.map(x => esc(x.name)).join(' · ')}</small><div class="mtags"><span class="tp">P ${Math.round(s.p)}g</span><span class="tc">C ${Math.round(s.c)}g</span><span class="tf">F ${Math.round(s.f)}g</span>${m.confidence ? `<span class="tai">AI · ${esc(m.confidence)}</span>` : ''}</div></div><div class="meal-k"><b>${fmt(s.k)}</b><small>kcal</small></div></div>`;
      });
      h += `</div>`;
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
    const ws0 = weekStart(today());
    let doneWeek = 0; for (let i = 0; i < 7; i++) { const x = DB.days[E.addDays(ws0, i)]; if (x && x.workout && x.workout.completed && x.workout.type !== 'rest' && x.workout.type !== 'cardio') doneWeek++; }
    const goal = DB.profile.trainDays || 4;
    let h = `<header class="pg"><h1>Train</h1><div class="wkgoal"><small>THIS WEEK</small><b>${doneWeek}/${goal}</b></div></header>`;
    h += `<div class="segbar">${Array.from({ length: goal }, (_, i) => `<i class="${i < doneWeek ? 'on' : ''}"></i>`).join('')}</div>`;
    if (VIEW !== today()) h += dayNav();
    if (!w) return h + '<div class="empty">No workout for this day.</div>';
    if (!w.completed && !w.startedAt && VIEW === today()) h += equipBar(w);
    if (w.startedAt && !w.completed) h += `<div class="live"><span class="pulse"></span><b id="elapsed">${fmtElapsed(Date.now() - w.startedAt)}</b><small>${workoutStats(w).done}/${workoutStats(w).sets} sets</small><button data-act="complete">Finish</button></div>`;
    h += workoutHero(w, false);
    if ((w.note || []).length) h += `<div class="card coach slim"><ul class="reasons">${[].concat(w.note).map(n => `<li>${esc(n)}</li>`).join('')}</ul></div>`;
    if (w.warmup) h += `<div class="warm">🔥 <b>Warm-up</b> · ${esc(w.warmup.replace(/^Warm-up 5 min:\s*/, ''))}</div>`;
    w.exercises.forEach((x, i) => {
      const prev = (DB.exLog[x.id] || []).filter(l => l.date !== VIEW).slice(-1)[0];
      const hint = E.overloadHint(x.id, (DB.exLog[x.id] || []).filter(l => l.date !== VIEW), x.reps);
      const logs = x.log || [], simple = x.pat === 'cardio' || x.pat === 'mobility';
      const allDone = x.sets && (x.done || []).filter(Boolean).length >= x.sets;
      h += `<div class="card ex ${allDone ? 'exdone' : ''}"><div class="ex-h"><span class="exn">${allDone ? '✓' : i + 1}</span><div class="ex-t"><b>${esc(x.name)}</b><small>${x.sets} × ${esc(x.reps)}${x.rest ? ` · rest ${x.rest}s` : ''}</small></div><span class="eqtag">${({ kb: 'KETTLEBELL', db: 'DUMBBELL', bb: 'BARBELL', gym: 'MACHINE', bw: 'BODYWEIGHT', bar: 'BAR', band: 'BAND' })[x.eq] || ''}</span></div>
        <small class="cue">${x.load ? `<b class="load">Use ${esc(x.load)}</b> · ` : ''}${esc(x.cue || '')}</small>${!w.completed && x.pat !== 'ai' && x.pat !== 'cardio' ? `<button class="swap" data-act="swapEx" data-e="${i}">⇄ Swap exercise</button>` : ''}${hint ? `<small class="hint">📈 ${esc(hint)}</small>` : ''}
        <div class="stbl">${simple ? '' : '<div class="st-h"><span>SET</span><span>PREVIOUS</span><span>KG</span><span>REPS</span><span></span></div>'}
        ${Array.from({ length: x.sets }, (_, s) => {
          const pv = prev && prev.sets && prev.sets[s];
          return `<div class="st ${x.done[s] ? 'on' : ''} ${simple ? 'simple' : ''}"><span class="sn">${s + 1}</span>${simple ? `<span class="sx">${esc(x.reps)}</span>` : `<span class="pv">${pv ? (pv.kg ? pv.kg + 'kg × ' : '') + pv.reps : '—'}</span><input type="number" inputmode="decimal" placeholder="${pv && pv.kg || '-'}" data-log="kg" data-e="${i}" data-s="${s}" value="${logs[s] && logs[s].kg || ''}"><input type="number" inputmode="numeric" placeholder="${pv && pv.reps || (String(x.reps).match(/\d+/) || [''])[0]}" data-log="reps" data-e="${i}" data-s="${s}" value="${logs[s] && logs[s].reps || ''}">`}<button class="chk" data-act="set" data-e="${i}" data-s="${s}">✓</button></div>`;
        }).join('')}</div></div>`;
    });
    if (VIEW === today() || !w.completed) {
      h += `<div class="stack">${w.completed ? '' : w.startedAt ? `<button class="primary big" data-act="complete">🏁 Finish workout</button>` : `<button class="primary big" data-act="startWk">▶ Start workout</button>`}<div class="row2"><button class="ghost" data-act="changeWk">🔄 Change</button>${!w.completed && !w.skipped ? `<button class="ghost" data-act="skipWk">⏭ Skip</button>` : ''}${w.completed ? `<button class="ghost" data-act="undoWk">↩ Undo</button>` : ''}</div></div>`;
    }
    if (VIEW === today()) h += tomorrowCard();
    // Muscles this week
    const heat = {}; let mx = 0;
    for (let i = 0; i < 7; i++) { const x = DB.days[E.addDays(today(), -i)]; if (!x || !x.workout || !x.workout.completed) continue; const m = musclesOf(x.workout); Object.keys(m.prim).forEach(k => { heat[k] = (heat[k] || 0) + m.prim[k]; mx = Math.max(mx, heat[k]); }); Object.keys(m.sec).forEach(k => { heat[k] = (heat[k] || 0) + m.sec[k] * 0.4; mx = Math.max(mx, heat[k]); }); }
    Object.keys(heat).forEach(k => heat[k] = heat[k] / (mx || 1));
    const fresh = ['chest', 'back', 'shoulders', 'quads', 'hamstrings', 'glutes', 'abs', 'biceps', 'triceps'].filter(k => !heat[k]);
    h += `<div class="card"><div class="sec-h">MUSCLES · LAST 7 DAYS</div><div class="mweek">${muscleMap(heat, 170)}<div class="mw-r"><small>Most worked</small><b>${Object.keys(heat).sort((a, b) => heat[b] - heat[a]).slice(0, 3).map(cap).join(', ') || '—'}</b><small>Fresh / not trained</small><b>${fresh.slice(0, 4).map(cap).join(', ') || 'All trained 💪'}</b></div></div></div>`;
    // Activity feed
    const feed = Object.keys(DB.days).sort().reverse().filter(k => DB.days[k].workout && DB.days[k].workout.completed && DB.days[k].workout.type !== 'rest').slice(0, 10);
    h += `<div class="sec-h out">YOUR ACTIVITY</div>`;
    if (!feed.length) h += `<div class="empty">Finished workouts will show up here.</div>`;
    feed.forEach(k => {
      const x = DB.days[k].workout, st = workoutStats(x);
      const dl = new Date(k + 'T12:00').toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short' });
      h += `<div class="card feed" data-act="pick" data-k="${k}" data-tab2="train"><div class="fd-h"><div class="avatar sm">${esc((DB.profile.name || 'U')[0].toUpperCase())}</div><div><b>${esc(DB.profile.name || 'You')}</b><small>${dl}${x.mode && x.mode !== 'auto' ? ' · ' + esc(x.mode) : ''}</small></div></div>
        <h3>${esc(x.title)}</h3><div class="fstats"><div><small>Time</small><b>${st.mins} min</b></div><div><small>Volume</small><b>${st.vol ? fmt(st.vol) + ' kg' : '—'}</b></div><div><small>Sets</small><b>${st.done}</b></div><div><small>Calories</small><b>${st.kcal}</b></div></div>
        <div class="fmap">${muscleMap(heatOf(x), 70)}<div class="ftags">${Object.keys(musclesOf(x).prim).slice(0, 5).map(m => `<span>${cap(m)}</span>`).join('')}</div></div></div>`;
    });
    return h;
  }
  const MODES = [['home', '🏠', 'Home'], ['kettlebell', '🔔', 'Kettlebell'], ['dumbbell', '🏋️', 'Dumbbell'], ['barbell', '🏋️‍♂️', 'Barbell'], ['gym', '🏢', 'Gym'], ['bodyweight', '🤸', 'No equipment']];
  function equipBar(w) {
    return `<div class="card eqbar"><div class="sec-h">TRAIN TODAY WITH</div><div class="eqchips">${MODES.map(([m, i, l]) => `<button class="eqc ${w.mode === m && w.source === 'custom' ? 'sel' : ''}" data-act="equipPick" data-m="${m}"><span>${i}</span>${l}</button>`).join('')}</div></div>`;
  }
  function kitText(mode) {
    const e = DB.profile.equipment || {};
    if (mode === 'kettlebell') return e.kbWeights ? `Your kettlebells: ${e.kbWeights}` : 'Tip: add your kettlebell weights in Profile so I can tell you which bell to use.';
    if (mode === 'dumbbell') return e.dbWeights ? `Your dumbbells: ${e.dbWeights}` : 'Tip: add your dumbbell weights in Profile so I can suggest loads.';
    if (mode === 'barbell') return 'Barbell + plates. Pull-ups or bodyweight rows are used where a barbell move doesn\'t fit.';
    if (mode === 'gym') return 'Full gym: barbells, machines, cables and dumbbells.';
    if (mode === 'bodyweight') return 'Just your body' + (e.pullupBar ? ' and your pull-up bar.' : '.');
    const items = [e.kettlebell && ('kettlebell' + (e.kbWeights ? ' (' + e.kbWeights + ')' : '')), e.dumbbells && ('dumbbells' + (e.dbWeights ? ' (' + e.dbWeights + ')' : '')), e.barbell && 'barbell', e.pullupBar && 'pull-up bar', e.bands && 'bands', e.bench && 'bench', e.rack && 'squat rack'].concat(e.other || []).filter(Boolean);
    return items.length ? 'Using what you have at home: ' + items.join(', ') + '.' : 'No home equipment saved yet: add photos in Profile → Training. Using bodyweight for now.';
  }
  function equipSheet(mode) {
    const d = ensureDay(VIEW), w = d.workout, p = DB.profile;
    const planned = w && w.source === 'plan' ? w.type : (w && w.plannedType) || E.planDay(p, VIEW, pastDays(VIEW, 10), DB.state).session.type;
    const rec = E.suggestFocus(p, VIEW, pastDays(VIEW, 10), planned);
    const [, icon, label] = MODES.find(x => x[0] === mode);
    const FOC = [['full', 'Full body'], ['upper', 'Upper body'], ['lower', 'Lower body'], ['push', 'Push'], ['pull', 'Pull'], ['legs', 'Legs'], ['cond', 'Conditioning']];
    let focus = rec.type, mins = p.sessionMin || 45;
    sheet(`<h3>${icon} ${label} workout</h3><p class="muted small">${esc(kitText(mode))}</p>
      <label>Focus</label><div class="focus">${FOC.map(([t, l]) => `<button class="chip ${t === rec.type ? 'sel' : ''}" data-f="${t}">${t === rec.type ? '✨ ' : ''}${l}</button>`).join('')}</div>
      <p class="small aiinfo">✨ Recommended: ${esc(rec.reason)}</p>
      <label>Time available</label><div class="row" id="mins">${[20, 30, 45, 60].map(m => `<button class="chip ${m === mins ? 'sel' : ''}" data-m="${m}">${m} min</button>`).join('')}</div>
      <button class="primary" id="build">Build my ${label.toLowerCase()} workout</button>`, s => {
      s.querySelectorAll('[data-f]').forEach(b => b.onclick = () => { focus = b.dataset.f; s.querySelectorAll('[data-f]').forEach(x => x.classList.toggle('sel', x === b)); });
      s.querySelectorAll('[data-m]').forEach(b => b.onclick = () => { mins = +b.dataset.m; s.querySelectorAll('[data-m]').forEach(x => x.classList.toggle('sel', x === b)); });
      s.querySelector('#build').onclick = () => {
        const n = E.buildSession(p, { type: focus, mode, minutes: mins, seed: VIEW + mode + focus + Math.random(), history: pastDays(VIEW, 4).map(x => x.workout && x.workout.exercises ? x.workout.exercises.map(e => e.id) : []), finisher: E.baseTargets(p).push !== 'normal' });
        n.source = 'custom'; n.advances = false; n.plannedType = planned;
        n.note = [focus === rec.type ? rec.reason : `You picked ${E.TEMPLATES[focus].title.toLowerCase()} with ${label.toLowerCase()}.`, "Tomorrow's plan will work around the muscles this session trains."];
        d.workout = n; save(); closeSheet(); render(); toast(`${label} workout ready 💪`);
      };
    });
  }
  function tomorrowCard() {
    const d = DB.days[today()], w = d && d.workout; if (!w) return '';
    const tk = E.addDays(today(), 1);
    const past = pastDays(tk, 10).map(x => x.date === today() ? { date: x.date, workout: Object.assign({}, x.workout, { completed: w.type !== 'rest' }) } : x);
    const st = Object.assign({}, DB.state, { rotation: (DB.state.rotation || 0) + (w.advances && !w.rotationCounted ? 1 : 0) });
    const r = E.planDay(DB.profile, tk, past, st);
    const why = (r.session.note || [])[0];
    return `<div class="card tmr"><div class="sec-h">TOMORROW${w.completed ? '' : ' (if you finish today)'}</div><div class="tmr-b"><div>${muscleMap(heatOf(r.session), 60)}</div><div><b>${esc(r.session.title)}</b><small>${r.session.type === 'cardio' || r.session.type === 'mobility' ? r.session.minutes + ' min' : r.session.exercises.length + ' exercises · ' + r.session.minutes + ' min'}</small>${why ? `<small class="muted">${esc(why)}</small>` : ''}</div></div></div>`;
  }
  const cap = s => ({ lowerback: 'Lower back' }[s] || s[0].toUpperCase() + s.slice(1));
  function fmtElapsed(ms) { const s = Math.floor(ms / 1000), m = Math.floor(s / 60); return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; }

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
    if (!w.startedAt) w.startedAt = Date.now() - w.minutes * 60000;
    w.completedAt = Date.now();
    const prs = [];
    w.exercises.forEach(x => {
      const sets = (x.log || []).filter(s => s && s.reps);
      if (sets.length) {
        const before = (DB.exLog[x.id] || []).filter(l => l.date !== VIEW);
        const prevMax = Math.max(0, ...before.flatMap(l => l.sets.map(s => +s.kg || 0)));
        const nowMax = Math.max(0, ...sets.map(s => +s.kg || 0));
        if (before.length && nowMax > prevMax) prs.push(`${x.name}: ${nowMax} kg (was ${prevMax} kg)`);
        DB.exLog[x.id] = before.concat([{ date: VIEW, sets }]).slice(-20);
      }
      x.done = Array.from({ length: x.sets }, () => true);
    });
    w.prs = prs;
    if (w.advances && !w.rotationCounted) { DB.state.rotation = (DB.state.rotation || 0) + 1; w.rotationCounted = true; }
    replanTomorrowIfFuture();
    save(); render(); showSummary(w);
  }
  function showSummary(w) {
    const st = workoutStats(w), n = Object.keys(DB.days).filter(k => DB.days[k].workout && DB.days[k].workout.completed && DB.days[k].workout.type !== 'rest').length;
    sheet(`<div class="sum"><div class="sum-badge">🏆</div><small>WORKOUT #${n} COMPLETE</small><h2>${esc(w.title)}</h2>
      <div class="sum-stats"><div><b>${st.mins}</b><small>MINUTES</small></div><div><b>${st.vol ? fmt(st.vol) : st.done}</b><small>${st.vol ? 'KG LIFTED' : 'SETS'}</small></div><div><b>${st.kcal}</b><small>KCAL</small></div></div>
      ${muscleMap(heatOf(w), 150)}
      ${(w.prs || []).length ? `<div class="prs"><b>🥇 New personal records</b>${w.prs.map(p => `<small>${esc(p)}</small>`).join('')}</div>` : ''}
      <p class="muted small">🔥 Workout streak: ${awards().run.train} day${awards().run.train === 1 ? '' : 's'} · ⚡ super streak ${awards().sup}. Tomorrow's plan adjusts around the muscles you just trained.</p>
      <button class="primary" data-act="closeSheet">Done</button></div>`);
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
    let h = `<header class="pg"><h1>Walk</h1><div class="streak ${awards().run.move ? '' : 'off'}">${__ic('flame')}<b>${awards().run.move}</b></div></header>`;
    if (VIEW !== today()) h += dayNav();
    const hc = STEPS.hc;
    if (AI.hasNative() && (hc === 'available' || hc === 'update')) h += `<div class="card warn" data-act="hcConnect">❤️ <b>Connect Health Connect</b> for accurate steps: the same count as your phone's health app, with watch steps included. <u>${hc === 'update' ? 'Install' : 'Connect'}</u></div>`;
    else if (AI.hasNative() && STEPS.source !== 'hc' && !STEPS.available) h += `<div class="card warn">This phone has no step-counter sensor. Add steps manually below.</div>`;
    else if (AI.hasNative() && STEPS.source !== 'hc' && !STEPS.granted) h += `<div class="card warn" data-act="stepPerm">👟 Allow <b>Physical activity</b> permission so I can count your steps. <u>Allow</u></div>`;
    // Gauge
    const f = Math.min(1, steps / t), R = 120, C = Math.PI * R;
    h += `<div class="card gauge"><svg viewBox="0 0 280 160"><path d="M20,150 A120,120 0 0 1 260,150" stroke="var(--line)" stroke-width="18" fill="none" stroke-linecap="round"/><path d="M20,150 A120,120 0 0 1 260,150" stroke="url(#gg)" stroke-width="18" fill="none" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - f)}"/><defs><linearGradient id="gg"><stop offset="0" stop-color="var(--act2)"/><stop offset="1" stop-color="var(--act)"/></linearGradient></defs></svg>
      <div class="g-in"><small>STEPS ${VIEW === today() ? 'TODAY' : ''}</small><b>${fmt(steps)}</b><span>Goal ${fmt(t)} · ${Math.round(f * 100)}%</span></div>
      ${STEPS.source === 'hc' ? '<div class="src">Synced from Health Connect</div>' : STEPS.source === 'ios' ? '' : AI.hasNative() ? '<div class="src">From phone sensor</div>' : ''}<div class="gstats"><div><b>${info.km}</b><small>KM</small></div><div><b>${Math.round(steps / 100)}</b><small>ACTIVE MIN</small></div><div><b>${info.kcal}</b><small>KCAL</small></div><div><b>${fmt(Math.max(0, t - steps))}</b><small>TO GO</small></div></div></div>`;
    // This week (Strava weekly summary)
    const ws = weekStart(today()); let wkSteps = 0; const bars = [];
    for (let i = 0; i < 7; i++) { const k = E.addDays(ws, i), v = k > today() ? 0 : stepsForDay(k); wkSteps += v; bars.push({ k, v, t: (DB.days[k] && DB.days[k].targets && DB.days[k].targets.steps) || t, fut: k > today() }); }
    const lastWs = E.addDays(ws, -7); let lastWk = 0; for (let i = 0; i < 7; i++) lastWk += stepsForDay(E.addDays(lastWs, i));
    const mx = Math.max(...bars.map(b => Math.max(b.v, b.t)), 1), W = 320, H = 110, bw = W / 7;
    const gy = H - t / mx * H;
    h += `<div class="card"><div class="sec-h">THIS WEEK</div><div class="wk-big"><div><b>${E.stepsInfo(wkSteps, p).km.toFixed(1)}</b><small>km</small></div><div><b>${fmt(wkSteps)}</b><small>steps</small></div><div class="${wkSteps >= lastWk ? 'up' : 'down'}"><b>${lastWk ? (wkSteps >= lastWk ? '▲' : '▼') + Math.abs(Math.round((wkSteps - lastWk) / lastWk * 100)) + '%' : '—'}</b><small>vs last week</small></div></div>
      <svg class="chart" viewBox="0 -4 ${W} ${H + 22}">${bars.map((b, i) => { const bh = b.v / mx * H; return `<rect x="${i * bw + 8}" y="${H - bh}" width="${bw - 16}" height="${Math.max(bh, 2)}" rx="5" fill="${b.fut ? 'var(--line)' : b.v >= b.t ? 'var(--act)' : 'var(--bar-dim)'}"/><text x="${i * bw + bw / 2}" y="${H + 16}" text-anchor="middle" ${b.k === VIEW ? 'fill="var(--txt)"' : ''}>${WD[i]}</text>`; }).join('')}<line x1="0" x2="${W}" y1="${gy}" y2="${gy}" stroke="var(--mut)" stroke-dasharray="4 4"/></svg></div>`;
    // Training log calendar (5 weeks)
    const cs = E.addDays(ws, -28); let cal = '';
    for (let i = 0; i < 35; i++) {
      const k = E.addDays(cs, i), fut = k > today(), v = fut ? 0 : stepsForDay(k), tt = (DB.days[k] && DB.days[k].targets && DB.days[k].targets.steps) || t;
      const sz = fut || !v ? 6 : Math.round(8 + Math.min(1.4, v / tt) * 14);
      cal += `<div class="cd" data-act="pick" data-k="${k}" ${fut ? 'style="opacity:.25"' : ''}><i style="width:${sz}px;height:${sz}px;background:${!v ? 'var(--line)' : v >= tt ? 'var(--act)' : 'var(--bar-dim)'}"></i><small>${+k.slice(8)}</small></div>`;
    }
    let hits = 0, best = 0, sum = 0; for (let i = 0; i < 28; i++) { const k = E.addDays(today(), -i), v = stepsForDay(k), tt = (DB.days[k] && DB.days[k].targets && DB.days[k].targets.steps) || t; sum += v; if (v >= tt) hits++; best = Math.max(best, v); }
    h += `<div class="card"><div class="sec-h">TRAINING LOG · 5 WEEKS</div><div class="calhd">${WD.map(x => `<small>${x}</small>`).join('')}</div><div class="cal">${cal}</div>
      <div class="fstats"><div><small>Daily avg</small><b>${fmt(sum / 28)}</b></div><div><small>Goal hit</small><b>${hits}/28</b></div><div><small>Best day</small><b>${fmt(best)}</b></div></div></div>`;
    h += `<div class="card"><div class="sec-h">ADD STEPS <span>Manual today: ${fmt(d.stepsManual || 0)}</span></div><small class="muted">For treadmill walks or when your phone wasn't with you.</small><div class="row wrap"><button class="chip" data-act="addSteps" data-n="1000">+1,000</button><button class="chip" data-act="addSteps" data-n="2000">+2,000</button><button class="chip" data-act="addSteps" data-n="5000">+5,000</button><button class="chip" data-act="addSteps" data-n="custom">Custom</button><button class="chip" data-act="addSteps" data-n="reset">Reset</button></div></div>`;
    return h;
  }

  // ---------------- ME ----------------
  function badges() {
    const days = Object.keys(DB.days).sort(), wos = days.filter(k => DB.days[k].workout && DB.days[k].workout.completed && DB.days[k].workout.type !== 'rest');
    const maxSteps = Math.max(0, ...days.map(stepsForDay));
    let protDays = 0, logStreak = 0, ls = 0;
    days.forEach(k => { const d = DB.days[k]; if (d.targets && E.dayTotals(d).protein >= d.targets.protein * 0.95) protDays++; if (d.meals && d.meals.length >= 3) { ls++; logStreak = Math.max(logStreak, ls); } else ls = 0; });
    let best = 0, run = 0; days.forEach(k => { if (isActive(k)) { run++; best = Math.max(best, run); } else run = 0; });
    const lost = (DB.profile.startWeightKg || DB.profile.weightKg) - DB.profile.weightKg;
    return [
      ['🏁', 'First workout', wos.length >= 1], ['💪', '10 workouts', wos.length >= 10], ['🏋️', '50 workouts', wos.length >= 50],
      ['🔥', '7-day streak', best >= 7], ['⚡', '30-day streak', best >= 30], ['👟', '10k steps day', maxSteps >= 10000],
      ['🚀', '20k steps day', maxSteps >= 20000], ['🥩', 'Protein × 7', protDays >= 7], ['📸', 'Logged 7 days', logStreak >= 7],
      ['⚡', 'First perfect day', awards().perfect >= 1], ['🏆', 'Perfect week', awards().perfectWeeks >= 1], ['💯', '100 perfect days', awards().perfect >= 100],
      ['⚖️', '−1 kg', lost >= 1], ['🎯', '−5 kg', lost >= 5], ['🏆', 'Goal reached', Math.abs(DB.profile.weightKg - DB.profile.targetWeightKg) < 0.5]
    ];
  }

  function weights() {
    return Object.keys(DB.days).sort().filter(k => DB.days[k].weight).map(k => ({ date: k, kg: DB.days[k].weight }));
  }
  function renderMe() {
    const p = DB.profile, bt = E.baseTargets(p), ws = weights(), B = window.Bodies;
    const start = p.startWeightKg || p.weightKg;
    const prog = p.targetWeightKg !== start ? Math.max(0, Math.min(100, (start - p.weightKg) / (start - p.targetWeightKg) * 100)) : 100;
    const wk = E.weeksToGoal(p);
    const days = Object.keys(DB.days), nW = days.filter(k => DB.days[k].workout && DB.days[k].workout.completed && DB.days[k].workout.type !== 'rest').length;
    const km = days.reduce((a, k) => a + E.stepsInfo(stepsForDay(k), p).km, 0);
    const since = new Date((p.startDate || today()) + 'T12:00').toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
    let h = `<div class="prof"><div class="avatar xl">${esc((p.name || 'U')[0].toUpperCase())}</div><h2>${esc(p.name || 'You')}</h2><small>${bt.goal === 'lose' ? 'Fat loss' : bt.goal === 'gain' ? 'Muscle gain' : 'Recomposition'} · Member since ${since}</small>
      <div class="pstats"><div><b>${nW}</b><small>Workouts</small></div><div><b>${km.toFixed(1)}</b><small>km walked</small></div><div><b>⚡${streak()}</b><small>Super streak</small></div></div></div>`;
    // Transformation
    h += `<div class="card"><div class="sec-h">TRANSFORMATION <span data-act="editProfile">Edit ›</span></div><div class="trans">
      <div class="tf"><div class="tfig">${B.svg(p.bodyType || 'average', p.sex)}</div><b>${start} kg</b><small>Start · ${(B.TYPES[p.bodyType] || {}).label || ''}</small></div>
      <div class="tmid"><b>${p.weightKg} kg</b><small>now</small><div class="track"><div class="fill" style="width:${prog}%;background:linear-gradient(90deg,var(--act),var(--acc))"></div></div><small>${prog.toFixed(0)}% there</small><small>${wk ? '~' + wk + ' wk to go' : ''}</small></div>
      <div class="tf"><div class="tfig">${B.svg(p.targetBody || 'athletic', p.sex)}</div><b>${p.targetWeightKg} kg</b><small>Goal · ${(B.TYPES[p.targetBody] || {}).label || ''}</small></div></div>
      ${bt.deadline ? `<p class="small aiinfo">${esc(deadlineText(p))}</p>` : ''}</div>`;
    // Weight chart
    h += `<div class="card"><div class="sec-h">WEIGHT <span>BMI ${E.bmi(p).toFixed(1)}</span></div>${weightChart(ws)}<button class="primary" data-act="body">Log weight · waist · sleep</button></div>`;
    h += awardsCard();
    // Coach
    h += `<div class="card"><div class="coach-h"><span class="cav">🤖</span><div><b>Ask your coach</b><small>Knows your plan, food and workouts</small></div></div><div class="chat">${DB.chat.slice(-6).map(m => `<div class="msg ${m.role}">${esc(m.text).replace(/\n/g, '<br>')}</div>`).join('') || '<small class="muted">Try: "What should I eat for dinner to hit protein?" or "My knee hurts on lunges, what instead?"</small>'}</div><div class="row"><input id="cq" placeholder="Ask anything…"><button class="primary sm" data-act="ask">Send</button></div></div>`;
    // Plan numbers
    h += `<div class="card"><div class="sec-h">YOUR PLAN</div><div class="kv"><span>Maintenance (TDEE)</span><b>${fmt(bt.tdee)} kcal</b><span>${bt.delta < 0 ? 'Deficit' : 'Surplus'}${p.calibration ? ' (incl. trend fix)' : ''}</span><b>${bt.delta > 0 ? '+' : ''}${fmt(bt.delta)} kcal</b><span>Base calories</span><b>${fmt(bt.kcal)} kcal</b><span>Protein · Carbs · Fat</span><b>${bt.protein} · ${bt.carbs} · ${bt.fat} g</b><span>Fibre · Water</span><b>${bt.fiber} g · ${(bt.water / 1000).toFixed(1)} L</b><span>Steps</span><b>${fmt(bt.steps)}</b><span>Expected change</span><b>${bt.ratePerWeek ? (bt.goal === 'lose' ? '−' : '+') + bt.ratePerWeek + ' kg/wk' : '—'}</b></div></div>`;
    // Settings list
    h += `<div class="list">${[['editProfile', '👤', 'Profile & goals'], ['foodPrefs', '🍽️', 'Food preferences'], ['themeSheet', '🎨', 'Appearance'], ['aiSettings', '🔑', 'AI settings'], ['backupSheet', '💾', 'Backup & restore' + (DB.settings.backupFolder ? ' · on' : ' · off')]].map(([a, i, l]) => `<button data-act="${a}"><span>${i}</span>${l}<i>›</i></button>`).join('')}<button data-act="reset" class="red"><span>🗑️</span>Reset everything<i>›</i></button></div>
      <p class="foot">GymCoach · your data stays on this phone. Not medical advice: check with a doctor before big changes, especially with health conditions.</p>`;
    return h;
  }

  function weightChart(ws) {
    if (ws.length < 2) return '<p class="muted small">Log your weight at least twice to see your trend.</p>';
    const pts = ws.slice(-60), W = 340, H = 130;
    const lo = Math.min(...pts.map(x => x.kg), DB.profile.targetWeightKg) - 0.5, hi = Math.max(...pts.map(x => x.kg)) + 0.5;
    const t0 = pts[0].date, span = Math.max(1, E.daysBetween(t0, pts[pts.length - 1].date));
    const X = k => E.daysBetween(t0, k) / span * (W - 20) + 10, Y = kg => H - (kg - lo) / (hi - lo) * H;
    const line = pts.map((x, i) => `${i ? 'L' : 'M'}${X(x.date).toFixed(1)},${Y(x.kg).toFixed(1)}`).join(' ');
    const area = line + ` L${X(pts[pts.length - 1].date).toFixed(1)},${H} L${X(t0).toFixed(1)},${H} Z`;
    const ty = Y(DB.profile.targetWeightKg), last = pts[pts.length - 1];
    return `<svg class="chart" viewBox="0 -8 ${W} ${H + 26}"><defs><linearGradient id="wg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--act)" stop-opacity=".45"/><stop offset="1" stop-color="var(--act)" stop-opacity="0"/></linearGradient></defs>
      <path d="${area}" fill="url(#wg)"/><line x1="0" x2="${W}" y1="${ty}" y2="${ty}" stroke="var(--acc)" stroke-dasharray="4 4" opacity=".7"/><text x="${W - 4}" y="${ty - 4}" text-anchor="end" fill="var(--acc)">goal ${DB.profile.targetWeightKg}</text>
      <path d="${line}" fill="none" stroke="var(--act)" stroke-width="2.5" stroke-linejoin="round"/><circle cx="${X(last.date)}" cy="${Y(last.kg)}" r="5" fill="var(--act)" stroke="var(--bg)" stroke-width="2"/>
      <text x="10" y="${H + 16}">${pts[0].date.slice(5)}</text><text x="${W - 10}" y="${H + 16}" text-anchor="end">${last.date.slice(5)}</text></svg>`;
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
  const HOME_EQ = [['kettlebell', '🔔 Kettlebell(s)'], ['dumbbells', '🏋️ Dumbbells'], ['pullupBar', '🪜 Pull-up bar'], ['bands', '🎗️ Resistance bands'], ['barbell', '🏋️ Barbell & plates'], ['bench', '🪑 Bench'], ['rack', '🗄️ Squat rack']];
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
      ${first ? '<h2>Let\'s build your plan 💪</h2><p class="muted">Answer once. You can change anything later in Me → Edit profile.</p>' + (AI.hasNative() ? '<button type="button" class="ghost restore1" id="restore1">📂 Used GymCoach before? Restore your backup</button>' : '') : '<h3>Edit profile & goals</h3>'}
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
    const r1 = form.querySelector('#restore1'); if (r1) r1.onclick = () => restore();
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
    $('#nav').style.display = 'none'; $('#fab').style.display = 'none';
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
      if (DB.profile && !confirm('Replace all current data with this backup?')) return;
      const keep = { key: DB.settings.key, provider: DB.settings.provider, backupFolder: DB.settings.backupFolder };
      DB = d; DB.settings = Object.assign({}, DB.settings || {}, { key: DB.settings && DB.settings.key || keep.key, backupFolder: keep.backupFolder || (DB.settings && DB.settings.backupFolder) });
      load2(); save(); applyTheme(); $('#nav').style.display = ''; TAB = 'today'; VIEW = today(); render();
      toast(`Restored ${Object.keys(DB.days).length} days of history`);
      if (!DB.settings.backupFolder) setTimeout(backupSheet, 800);
    } catch (e) { if (e.message !== 'cancelled') toast(e.message); }
  }

  // ---------------- auto-backup (Android: a folder you choose, survives reinstall) ----------------
  let backupTimer = null;
  function backupData() { return JSON.stringify(Object.assign({}, DB, { settings: Object.assign({}, DB.settings, { key: '' }) })); }
  function scheduleBackup() {
    if (!DB.settings || !DB.settings.backupFolder || !AI.hasNative() || !window.Native.autoBackup) return;
    clearTimeout(backupTimer);
    backupTimer = setTimeout(runBackup, 15000);
  }
  async function runBackup(manual) {
    clearTimeout(backupTimer);
    try {
      await AI.call('autoBackup', backupData());
      DB.state.lastBackup = Date.now();
      try { localStorage.setItem(STORE, JSON.stringify(DB)); } catch (e) { }
      if (manual) toast('✅ Backed up');
    } catch (e) {
      if (/folder/i.test(e.message)) { DB.settings.backupFolder = null; try { localStorage.setItem(STORE, JSON.stringify(DB)); } catch (x) { } }
      if (manual) toast('Backup failed: ' + e.message);
    }
  }
  function ago(ts) {
    if (!ts) return 'never';
    const m = Math.round((Date.now() - ts) / 60000);
    return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : Math.round(m / 1440) + ' days ago';
  }
  function backupSheet() {
    const on = !!DB.settings.backupFolder;
    sheet(`<h3>Backup & restore</h3>
      <div class="bk ${on ? 'on' : ''}"><b>${on ? '✅ Auto-backup is on' : '⚠️ Auto-backup is off'}</b><small>${on ? `Folder: ${esc(DB.settings.backupFolder)} · last backup ${ago(DB.state.lastBackup)}` : 'If you uninstall the app or change phones, your history is lost.'}</small></div>
      <p class="muted small">GymCoach saves <b>GymCoach-backup.json</b> into a folder on your phone after every change, plus a weekly copy (last 4 weeks are kept). Files in that folder stay even if you uninstall GymCoach. On a new install, tap <b>Restore</b> on the first screen and pick the file.</p>
      <p class="muted small">Tip: choose or create a folder like <b>Documents/GymCoach</b>. To survive losing the phone too, copy the file to Google Drive now and then. Your AI key is never put in the backup.</p>
      <button class="primary" id="bkpick">${on ? 'Change folder' : 'Choose backup folder'}</button>
      ${on ? '<button class="ghost" id="bknow">Back up now</button>' : ''}
      <button class="ghost" data-act="backup">Save a copy to Downloads</button>
      <button class="ghost" data-act="restore">Restore from a backup file</button>`, s => {
      s.querySelector('#bkpick').onclick = async () => {
        try { const name = await AI.call('pickBackupFolder'); DB.settings.backupFolder = name; save(); await runBackup(true); backupSheet(); }
        catch (e) { if (e.message !== 'cancelled') toast(e.message); }
      };
      const n = s.querySelector('#bknow'); if (n) n.onclick = async () => { await runBackup(true); backupSheet(); };
    });
  }

  function load2() { DB.state = DB.state || { rotation: 0 }; DB.exLog = DB.exLog || {}; DB.recentFoods = DB.recentFoods || []; DB.chat = DB.chat || []; }


  function addFoodSheet(mt) {
    NEXT_MEAL = mt || null;
    sheet(`<h3>Add to ${mt ? mt : 'your day'}</h3><div class="addgrid">
      <button data-act="photo" data-cam="1"><span>📷</span><b>Snap photo</b><small>AI reads the plate</small></button>
      <button data-act="photo" data-cam="0"><span>🖼️</span><b>From gallery</b><small>Pick a meal photo</small></button>
      <button data-act="describe"><span>✍️</span><b>Describe</b><small>"2 roti, dal, sabzi"</small></button>
      <button data-act="recent"><span>🕘</span><b>Recent</b><small>One tap re-add</small></button>
      <button data-act="manual"><span>➕</span><b>Manual</b><small>Type the numbers</small></button></div>`);
  }
  function fabSheet() {
    NEXT_MEAL = null;
    sheet(`<h3>Quick log</h3><div class="addgrid">
      <button data-act="photo" data-cam="1"><span>📷</span><b>Snap meal</b><small>Photo → nutrition</small></button>
      <button data-act="describe"><span>✍️</span><b>Describe meal</b><small>Type what you ate</small></button>
      <button data-act="glassAdd"><span>💧</span><b>+250 ml water</b><small>One glass</small></button>
      <button data-act="body"><span>⚖️</span><b>Weight</b><small>Weight, waist, sleep</small></button>
      <button data-act="startWk"><span>🏋️</span><b>Start workout</b><small>Today's session</small></button>
      <button data-act="stepsAdd"><span>👟</span><b>Add steps</b><small>Treadmill / manual</small></button></div>`);
  }

  // ---------------- theme ----------------
  const THEMES = [['gold', 'Obsidian Gold', '#0b0b0c', '#d9b77e', '#e3a077'], ['violet', 'Midnight Violet', '#0b0a10', '#b3a4ff', '#f0a6c9'], ['mint', 'Arctic Mint', '#080b0c', '#7fe0c4', '#5fb6f2'], ['energy', 'Energy (original)', '#0d1110', '#b6f24a', '#ff6b2c']];
  function applyTheme() {
    const t = (DB.settings && DB.settings.theme) || 'gold';
    document.documentElement.setAttribute('data-theme', t);
    const m = document.querySelector('meta[name=theme-color]'); const th = THEMES.find(x => x[0] === t); if (m && th) m.content = th[2];
  }
  function themeSheet() {
    const cur = DB.settings.theme || 'gold';
    sheet(`<h3>Appearance</h3><div class="themes">${THEMES.map(([k, l, bg, a, b]) => `<button class="theme ${k === cur ? 'sel' : ''}" data-th="${k}"><span class="sw" style="background:${bg}"><i style="background:${a}"></i><i style="background:${b}"></i></span><b>${l}</b></button>`).join('')}</div><button class="primary" data-act="closeSheet">Done</button>`, s => {
      s.querySelectorAll('[data-th]').forEach(b => b.onclick = () => { DB.settings.theme = b.dataset.th; save(); applyTheme(); s.querySelectorAll('[data-th]').forEach(x => x.classList.toggle('sel', x === b)); render(); });
    });
  }

  // ---------------- render & events ----------------
  function render() {
    if (!DB.profile) return onboarding();
    refreshSteps();
    AW_CACHE = null;
    const v = { today: renderToday, food: renderFood, train: renderTrain, walk: renderWalk, me: renderMe }[TAB]();
    app().innerHTML = v;
    document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('on', b.dataset.tab === TAB));
    $('#fab').style.display = (TAB === 'today' || TAB === 'food') ? '' : 'none';
    setTimeout(maybeCelebrate, 400);
    save();
  }

  const ACTIONS = {
    tab: el => go(el.dataset.tab),
    pick: el => { syncSetInputs(); VIEW = el.dataset.k; if (el.dataset.tab2) TAB = el.dataset.tab2; render(); window.scrollTo(0, 0); },
    week: el => { syncSetInputs(); let k = E.addDays(VIEW, +el.dataset.n); if (k > today()) k = today(); VIEW = k; render(); },
    glass: el => { const d = ensureDay(VIEW), i = +el.dataset.i; d.water = (Math.floor((d.water || 0) / 250) === i + 1) ? i * 250 : (i + 1) * 250; save(); render(); },
    startWk: () => { closeSheet(); const d = ensureDay(VIEW); if (d.workout && d.workout.type !== 'rest' && !d.workout.completed && !d.workout.startedAt) d.workout.startedAt = Date.now(); TAB = 'train'; save(); render(); window.scrollTo(0, 0); },
    summary: () => showSummary(ensureDay(VIEW).workout),
    addFood: el => addFoodSheet(el.dataset.m),
    fab: () => fabSheet(),
    backupSheet: () => backupSheet(),
    dismissBk: () => { DB.state.bkNagged = today(); save(); render(); },
    themeSheet: () => themeSheet(),
    awardsSheet: () => awardsSheet(),
    equipPick: el => equipSheet(el.dataset.m),
    swapEx: el => { syncSetInputs(); const w = ensureDay(VIEW).workout, i = +el.dataset.e; const n = E.swapExercise(DB.profile, w, i); if (!n) return toast('No other option for this move with this equipment'); w.exercises[i] = n; save(); render(); toast('Swapped to ' + n.name); },
    glassAdd: () => { closeSheet(); const d = ensureDay(VIEW); d.water = (d.water || 0) + 250; save(); render(); toast('💧 +250 ml'); },
    stepsAdd: () => { closeSheet(); go('walk'); },
    day: el => { const n = +el.dataset.n; const k = E.addDays(VIEW, n); if (k > today()) return; syncSetInputs(); VIEW = k; render(); },
    water: el => { const d = ensureDay(VIEW); d.water = Math.max(0, (d.water || 0) + +el.dataset.n); save(); render(); },
    photo: el => { closeSheet(); photoMeal(el.dataset.cam === '1'); },
    describe: () => { closeSheet(); describeMeal(); },
    manual: () => { closeSheet(); editMeal({ type: guessMeal(), items: [blankItem()] }, -1); },
    recent: () => { closeSheet(); recentFoods(); },
    editMeal: el => editMeal(ensureDay(VIEW).meals[+el.dataset.i], +el.dataset.i),
    body: () => { closeSheet(); logBody(); },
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
    hcConnect: () => { try { window.Native.requestHealthConnect(); } catch (e) { } },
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

  setInterval(() => { const el = document.getElementById('elapsed'); const d = DB && DB.days && DB.days[VIEW]; if (el && d && d.workout && d.workout.startedAt) el.textContent = fmtElapsed(Date.now() - d.workout.startedAt); }, 1000);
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
  applyTheme();
  refreshSteps();
  if (DB.profile) { ensureDay(today()); }
  render();
})();

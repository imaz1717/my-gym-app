/* AI + native bridge helpers */
(function () {
  'use strict';
  const pending = {};
  let seq = 0;
  const hasNative = () => typeof window.Native !== 'undefined';

  // Called by Java: window.__native(id, ok, data)
  window.__native = function (id, ok, data) {
    const p = pending[id];
    if (!p) return;
    delete pending[id];
    ok ? p.res(data) : p.rej(new Error(data || 'Failed'));
  };

  function call(method, ...args) {
    return new Promise((res, rej) => {
      if (!hasNative() || typeof window.Native[method] !== 'function') return rej(new Error('Not available outside the Android app'));
      const id = 'c' + (++seq);
      pending[id] = { res, rej };
      try { window.Native[method](id, ...args); } catch (e) { delete pending[id]; rej(e); }
    });
  }

  async function http(method, url, headers, body) {
    if (hasNative()) {
      const raw = await call('http', method, url, JSON.stringify(headers || {}), body || '');
      const r = JSON.parse(raw);
      return { status: r.status, text: r.body };
    }
    const res = await fetch(url, { method, headers, body: body || undefined });
    return { status: res.status, text: await res.text() };
  }

  function extractJSON(text) {
    if (!text) throw new Error('Empty AI response');
    let t = text.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
    const a = t.indexOf('{'), b = t.lastIndexOf('}');
    if (a >= 0 && b > a) t = t.slice(a, b + 1);
    return JSON.parse(t);
  }

  // settings: {provider:'gemini'|'claude', key, model}
  async function ask(settings, { system, text, image, images, json, maxTokens }) {
    const imgs = (images || []).concat(image ? [image] : []);
    if (!settings || !settings.key) throw new Error('Add your AI API key in Me → AI settings first.');
    if (settings.provider === 'claude') {
      const content = [];
      imgs.forEach(im => content.push({ type: 'image', source: { type: 'base64', media_type: im.mime || 'image/jpeg', data: im.b64 } }));
      content.push({ type: 'text', text: text + (json ? '\n\nRespond with ONLY valid JSON, no other text.' : '') });
      const body = { model: settings.model || 'claude-sonnet-5-5', max_tokens: maxTokens || 2000, system, messages: [{ role: 'user', content }] };
      const r = await http('POST', 'https://api.anthropic.com/v1/messages', {
        'content-type': 'application/json', 'x-api-key': settings.key, 'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true'
      }, JSON.stringify(body));
      let j; try { j = JSON.parse(r.text); } catch (e) { throw new Error('AI error ' + r.status); }
      if (r.status >= 400) throw new Error((j.error && j.error.message) || ('AI error ' + r.status));
      const out = (j.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n');
      return json ? extractJSON(out) : out;
    }
    // Gemini
    const model = settings.model || 'gemini-flash-latest';
    const parts = [];
    imgs.forEach(im => parts.push({ inline_data: { mime_type: im.mime || 'image/jpeg', data: im.b64 } }));
    parts.push({ text });
    const body = { contents: [{ role: 'user', parts }], systemInstruction: { parts: [{ text: system }] }, generationConfig: { temperature: 0.3, maxOutputTokens: maxTokens || 4000 } };
    if (json) body.generationConfig.responseMimeType = 'application/json';
    const r = await http('POST', 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent', {
      'content-type': 'application/json', 'x-goog-api-key': settings.key
    }, JSON.stringify(body));
    let j; try { j = JSON.parse(r.text); } catch (e) { throw new Error('AI error ' + r.status); }
    if (r.status >= 400) throw new Error((j.error && j.error.message) || ('AI error ' + r.status));
    const cand = (j.candidates || [])[0];
    const out = cand && cand.content && cand.content.parts ? cand.content.parts.map(p => p.text || '').join('') : '';
    if (!out) throw new Error('AI returned no answer' + (cand && cand.finishReason ? ' (' + cand.finishReason + ')' : ''));
    return json ? extractJSON(out) : out;
  }

  const FOOD_SCHEMA = `{"items":[{"name":"string","portion":"e.g. 2 rotis / 1 katori (150 g)","grams":number,"kcal":number,"protein":number,"carbs":number,"fat":number,"fiber":number,"sugar":number,"sodium":number}],"meal_name":"short name","confidence":"low|medium|high","notes":"one short sentence: assumptions, hidden oil/ghee, tips"}`;

  function foodSystem(profile) {
    return `You are a precise nutritionist who estimates nutrition from meal photos and descriptions. The user mostly eats ${profile.cuisine || 'Indian'} food and is ${({ veg: 'vegetarian', egg: 'eggetarian', nonveg: 'non-vegetarian', vegan: 'vegan' })[profile.diet] || 'of unspecified diet'}. ` +
      `Identify every distinct food and drink, estimate the portion in grams using plate, bowl, katori and hand sizes as scale, and include typical cooking oil or ghee for home or restaurant style. ` +
      `Units: protein, carbs, fat, fiber and sugar in grams; sodium in mg; energy in kcal. Use realistic Indian household values (e.g. 1 medium roti ≈ 30 g dough ≈ 80 kcal; 1 katori dal ≈ 150 g). ` +
      `If the user gives a correction or description, trust it over the photo. Output JSON exactly matching: ${FOOD_SCHEMA}`;
  }

  async function analyzeFood(settings, profile, image, note) {
    const text = (image ? 'Analyse this meal photo.' : 'Estimate nutrition for this meal.') + (note ? ` User note: "${note}"` : '');
    const r = await ask(settings, { system: foodSystem(profile), text, image, json: true });
    const n = v => Math.max(0, Math.round((+v || 0) * 10) / 10);
    r.items = (r.items || []).map(it => ({
      name: String(it.name || 'Food'), portion: String(it.portion || ''), grams: n(it.grams),
      kcal: Math.round(+it.kcal || 0), protein: n(it.protein), carbs: n(it.carbs), fat: n(it.fat), fiber: n(it.fiber), sugar: n(it.sugar), sodium: Math.round(+it.sodium || 0)
    }));
    return r;
  }

  async function customWorkout(settings, profile, request, minutes, recentText) {
    const eq = Object.entries(profile.equipment || {}).filter(([k, v]) => v === true).map(([k]) => k).join(', ') || 'bodyweight only';
    const inj = Object.entries(profile.injuries || {}).filter(([k, v]) => v).map(([k]) => k).join(', ');
    const system = `You are an expert strength coach. Design a safe, effective single workout session. User: ${profile.sex === 'f' ? 'female' : 'male'}, ${profile.age} y, ${profile.weightKg} kg, goal ${window.Engine.goalOf(profile)} toward ${profile.targetBody || 'fit'} body. Equipment: ${eq}${profile.equipment && profile.equipment.kbWeights ? ' (kettlebells: ' + profile.equipment.kbWeights + ')' : ''}${profile.equipment && profile.equipment.dbWeights ? ' (dumbbells: ' + profile.equipment.dbWeights + ')' : ''}. Injuries/limits: ${inj || 'none'} ${profile.injuryNotes || ''}. Recent training: ${recentText}. ` +
      `Output JSON: {"title":"string","type":"full|upper|lower|push|pull|legs|cond|mobility|cardio","minutes":number,"warmup":"string","exercises":[{"name":"string","sets":number,"reps":"string like 10-12 or 30 s","rest":seconds,"cue":"one short form cue"}],"note":"one sentence on why this fits today"}`;
    const r = await ask(settings, { system, text: `Request: ${request}. Session length: about ${minutes} minutes.`, json: true });
    return r;
  }

  async function coach(settings, contextText, history, question) {
    const system = 'You are a friendly, direct personal fitness and nutrition coach inside the user\'s private gym app. Use the data provided. Be specific and practical, use Indian food examples when relevant, keep answers short for a phone screen (under 150 words) unless asked for more. You are not a doctor: for pain, illness or medical conditions, advise seeing one.';
    const convo = history.slice(-6).map(m => (m.role === 'user' ? 'User: ' : 'Coach: ') + m.text).join('\n');
    return ask(settings, { system, text: `My data:\n${contextText}\n\nConversation so far:\n${convo}\n\nUser: ${question}`, maxTokens: 1200 });
  }

  async function analyzeBody(settings, profile, image) {
    const system = 'You are an experienced fitness coach assessing physique from a photo for a private fitness app. Be objective and kind. Output JSON only.';
    const text = `This is the user's own photo (${profile.sex === 'f' ? 'female' : 'male'}, ${profile.age || '?'} y, ${profile.heightCm || '?'} cm, ${profile.weightKg || '?'} kg). Classify their current body type as exactly one of: slim, average, skinnyfat, stocky, overweight, obese. Estimate body fat %. JSON: {"body_type":"...","body_fat_pct":number,"notes":"one short, encouraging sentence on what to focus on"}`;
    const r = await ask(settings, { system, text, image, json: true, maxTokens: 800 });
    const ok = ['slim', 'average', 'skinnyfat', 'stocky', 'overweight', 'obese'];
    return { type: ok.includes(r.body_type) ? r.body_type : null, bf: Math.round(+r.body_fat_pct || 0) || null, notes: r.notes || '' };
  }

  async function analyzeEquipment(settings, images) {
    const system = 'You identify home workout equipment in photos. Output JSON only.';
    const text = 'List the workout equipment visible in these photos of my home. Read weight markings on kettlebells/dumbbells/plates if visible. JSON: {"kettlebell":bool,"kb_weights":"e.g. 12 kg, 16 kg or empty","dumbbells":bool,"db_weights":"string or empty","pullupBar":bool,"bands":bool,"barbell":bool,"bench":bool,"rack":bool,"other":["mat","skipping rope",...],"summary":"one short sentence"}';
    const r = await ask(settings, { system, text, images, json: true, maxTokens: 800 });
    return r;
  }

  window.AI = { analyzeBody, analyzeEquipment, call, http, ask, analyzeFood, customWorkout, coach, hasNative };
})();

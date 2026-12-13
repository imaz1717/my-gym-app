/* GymCoach engine: targets, daily adaptation and workout generation.
   Pure functions, no DOM. Works in the browser (window.Engine) and in Node (module.exports). */
(function (root) {
  'use strict';

  // ---------- helpers ----------
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const r5 = v => Math.round(v / 5) * 5;
  const r50 = v => Math.round(v / 50) * 50;

  function dateKey(d) {
    const x = d instanceof Date ? d : new Date(d);
    const m = String(x.getMonth() + 1).padStart(2, '0');
    const day = String(x.getDate()).padStart(2, '0');
    return `${x.getFullYear()}-${m}-${day}`;
  }
  function addDays(key, n) {
    const [y, m, d] = key.split('-').map(Number);
    const x = new Date(y, m - 1, d + n, 12);
    return dateKey(x);
  }
  function daysBetween(a, b) {
    const [y1, m1, d1] = a.split('-').map(Number);
    const [y2, m2, d2] = b.split('-').map(Number);
    return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
  }
  // Seeded random so a given day always produces the same workout.
  function seeded(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return function () {
      h += 0x6D2B79F5; let t = h;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ---------- body & targets ----------
  const ACTIVITY = { sedentary: 1.2, light: 1.375, moderate: 1.55, active: 1.725 };
  const RATE = { // kg per week
    lose: { gentle: 0.25, normal: 0.5, fast: 0.75 },
    gain: { gentle: 0.125, normal: 0.25, fast: 0.4 }
  };

  function bmi(p) { const h = p.heightCm / 100; return p.weightKg / (h * h); }

  function goalOf(p) {
    const diff = (p.targetWeightKg || p.weightKg) - p.weightKg;
    if (diff <= -1) return 'lose';
    if (diff >= 1) return 'gain';
    return 'recomp';
  }

  function bmr(p) {
    if (p.bodyFat && p.bodyFat > 3 && p.bodyFat < 60) {
      const lbm = p.weightKg * (1 - p.bodyFat / 100);
      return 370 + 21.6 * lbm;
    }
    return 10 * p.weightKg + 6.25 * p.heightCm - 5 * p.age + (p.sex === 'f' ? -161 : 5);
  }

  // Safe limits on how fast weight should change.
  function rateCap(p, goal) { return goal === 'lose' ? Math.min(1.0, p.weightKg * 0.01) : 0.5; }

  // Deadline info when the user set target months: what's needed vs what's safe.
  function deadlineInfo(p, goal) {
    if (!p.targetDate || goal === 'recomp') return null;
    const now = p._today || dateKey(new Date());
    const days = Math.max(7, daysBetween(now, p.targetDate));
    const weeksLeft = days / 7;
    const diff = Math.abs((p.targetWeightKg || p.weightKg) - p.weightKg);
    const need = diff / weeksLeft;
    const cap = rateCap(p, goal);
    const rate = clamp(need, goal === 'lose' ? 0.1 : 0.05, cap);
    return { weeksLeft: Math.round(weeksLeft), monthsLeft: +(days / 30.44).toFixed(1), need: +need.toFixed(2), rate: +rate.toFixed(2), capped: need > cap + 0.005, etaWeeks: Math.ceil(diff / rate - 0.01) };
  }

  // Base (unadjusted) targets from the profile.
  function baseTargets(p) {
    const goal = goalOf(p);
    const B = bmr(p);
    const tdee = B * (ACTIVITY[p.activity] || 1.375);
    const dl = deadlineInfo(p, goal);
    let delta = 0, ratePerWeek = 0;
    if (goal === 'lose') {
      ratePerWeek = dl ? dl.rate : Math.min(RATE.lose[p.pace || 'normal'], p.weightKg * 0.01);
      delta = -ratePerWeek * 7700 / 7;
    } else if (goal === 'gain') {
      ratePerWeek = dl ? dl.rate : RATE.gain[p.pace || 'normal'];
      delta = ratePerWeek * 7700 / 7;
    } else {
      delta = p.targetBody === 'muscular' ? 100 : -150;
    }
    delta += (p.calibration || 0);
    const floor = Math.max(p.sex === 'f' ? 1200 : 1500, Math.ceil(B * 0.95 / 50) * 50);
    const kcal = Math.max(floor, r50(tdee + delta));

    // Steps: base by goal, more when a deadline needs a faster loss or food can't go lower safely.
    let steps = goal === 'lose' ? 10000 : goal === 'recomp' ? 9000 : 7500;
    let push = 'normal';
    if (goal === 'lose') {
      if (ratePerWeek >= 0.6) { push = 'high'; steps += 2000; }
      else if (ratePerWeek >= 0.45 && dl) { push = 'medium'; steps += 1000; }
      const missing = (tdee + delta) < floor ? floor - (tdee + delta) : 0; // kcal/day the diet can't cover
      if (missing > 0) steps += Math.min(4000, Math.round(missing / (0.04 * p.weightKg / 70) / 500) * 500);
      steps = Math.min(15000, steps);
    }

    const B_ = bmi(p);
    const h = p.heightCm / 100;
    // Reference weight for protein: don't over-prescribe when carrying a lot of fat.
    const refW = B_ > 27 ? Math.max(p.targetWeightKg || 0, 25 * h * h) : p.weightKg;
    const protPerKg = goal === 'gain' ? 1.8 : push === 'high' ? 2.2 : 2.0;
    const protein = r5(refW * protPerKg);
    return finishMacros({
      goal, bmr: Math.round(B), tdee: Math.round(tdee), delta: Math.round(delta), ratePerWeek: +ratePerWeek.toFixed(2),
      kcal, protein, steps, push, deadline: dl,
      water: r50(p.weightKg * 35),
      sodium: 2300
    }, p);
  }

  function finishMacros(t, p) {
    const fatMin = 0.6 * p.weightKg;
    t.fat = Math.round(Math.max(fatMin, (t.kcal * 0.27) / 9));
    t.carbs = Math.max(50, Math.round((t.kcal - t.protein * 4 - t.fat * 9) / 4));
    t.fiber = clamp(Math.round(t.kcal / 1000 * 14), 25, 45);
    t.sugar = Math.round(t.kcal * 0.10 / 4);
    return t;
  }

  // Sum of food logged in a day.
  function dayTotals(day) {
    const t = { kcal: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, sugar: 0, sodium: 0 };
    ((day && day.meals) || []).forEach(m => (m.items || []).forEach(it => {
      t.kcal += +it.kcal || 0; t.protein += +it.protein || 0; t.carbs += +it.carbs || 0;
      t.fat += +it.fat || 0; t.fiber += +it.fiber || 0; t.sugar += +it.sugar || 0; t.sodium += +it.sodium || 0;
    }));
    Object.keys(t).forEach(k => t[k] = Math.round(t[k]));
    return t;
  }

  // Targets for `key`, adapted from the previous day's results.
  // prevDay: stored day object (with .targets snapshot, meals, water, steps).
  function adaptedTargets(p, prevDay, prevSteps) {
    const base = baseTargets(p);
    const t = Object.assign({}, base);
    const reasons = [];
    if (!prevDay || !prevDay.targets) return { targets: t, reasons };
    const pt = prevDay.targets;
    const eaten = dayTotals(prevDay);
    const logged = (prevDay.meals || []).length > 0;

    const partial = logged && eaten.kcal < pt.kcal * 0.5;
    if (partial) reasons.push(`Yesterday's log only has ${eaten.kcal} kcal, which looks incomplete, so calories weren't raised. Log every meal so the plan can adapt properly.`);
    if (logged && !partial) {
      const kd = eaten.kcal - pt.kcal;
      if (Math.abs(kd) >= 150) {
        const adj = kd > 0 ? -Math.min(400, Math.round(kd * 0.5)) : Math.min(300, Math.round(-kd * 0.5));
        t.kcal = r50(t.kcal + adj);
        reasons.push(kd > 0
          ? `Yesterday you ate ${kd} kcal over target, so today's calories are ${-adj} lower.`
          : `Yesterday you ate ${-kd} kcal under target, so today has ${adj} extra calories to recover.`);
      }
      const pd = pt.protein - eaten.protein;
      if (pd >= 10) {
        const add = Math.min(25, Math.round(pd * 0.5));
        t.protein += add;
        reasons.push(`Protein was ${pd} g short yesterday, so today's target is +${add} g.`);
      }
      const fd = pt.fiber - eaten.fiber;
      if (fd >= 5) {
        const add = Math.min(8, Math.round(fd * 0.3));
        t.fiber += add;
        reasons.push(`Fibre was ${fd} g short yesterday, so today's target is +${add} g. Add veg, dal, fruit or oats.`);
      }
    } else if (!logged) {
      reasons.push('No food was logged yesterday, so today uses your normal targets.');
    }

    const floor = Math.max(p.sex === 'f' ? 1200 : 1500, Math.ceil(base.bmr * 0.95 / 50) * 50);
    t.kcal = Math.max(floor, t.kcal);

    if (typeof prevSteps === 'number' && pt.steps) {
      const sd = pt.steps - prevSteps;
      if (sd > 500) {
        const add = Math.min(3000, Math.round(sd * 0.3 / 100) * 100);
        if (add > 0) { t.steps = base.steps + add; reasons.push(`You walked ${sd} steps less than target yesterday, so today's target is +${add} steps.`); }
      }
    }
    const wd = (pt.water || 0) - (prevDay.water || 0);
    if (prevDay.water > 0 && wd > 500) {
      const add = Math.min(750, r50(wd * 0.3));
      t.water += add; reasons.push(`Water was ${wd} ml short yesterday, so today's target is +${add} ml.`);
    }
    // Recompute carbs/fat around adjusted calories, keeping protein.
    t.fat = Math.round(Math.max(0.6 * p.weightKg, (t.kcal * 0.27) / 9));
    t.carbs = Math.max(50, Math.round((t.kcal - t.protein * 4 - t.fat * 9) / 4));
    t.sugar = Math.round(t.kcal * 0.10 / 4);
    return { targets: t, reasons };
  }

  // Weekly calibration from the real weight trend. Returns {calibration, note} or null.
  function calibrate(p, weights /* [{date,kg}] sorted */, adherence /* 0..1 */, today) {
    const goal = goalOf(p);
    if (goal === 'recomp') return null;
    if (p.lastCalibrated && daysBetween(p.lastCalibrated, today) < 7) return null;
    const recent = weights.filter(w => daysBetween(w.date, today) <= 21);
    if (recent.length < 4) return null;
    const span = daysBetween(recent[0].date, recent[recent.length - 1].date);
    if (span < 10) return null;
    // Least squares slope (kg/day)
    const xs = recent.map(w => daysBetween(recent[0].date, w.date)), ys = recent.map(w => w.kg);
    const mx = xs.reduce((a, b) => a + b, 0) / xs.length, my = ys.reduce((a, b) => a + b, 0) / ys.length;
    let num = 0, den = 0;
    xs.forEach((x, i) => { num += (x - mx) * (ys[i] - my); den += (x - mx) * (x - mx); });
    const perWeek = den ? (num / den) * 7 : 0;
    const expected = baseTargets(p).ratePerWeek * (goal === 'lose' ? -1 : 1);
    let cal = p.calibration || 0, note = null;
    if (adherence < 0.7) return { calibration: cal, note: 'Weight trend not adjusted: log food on more days so the trend can be trusted.' };
    if (goal === 'lose') {
      if (perWeek > expected * 0.5) { cal = Math.max(-300, cal - 100); note = `Weight is dropping slower than planned (${perWeek.toFixed(2)} kg/wk), so base calories are 100 lower.`; }
      else if (perWeek < expected * 1.5) { cal = Math.min(300, cal + 100); note = `Weight is dropping faster than planned (${perWeek.toFixed(2)} kg/wk), so base calories are 100 higher to protect muscle.`; }
    } else {
      if (perWeek < expected * 0.5) { cal = Math.min(300, cal + 100); note = `Weight is rising slower than planned (${perWeek.toFixed(2)} kg/wk), so base calories are 100 higher.`; }
      else if (perWeek > expected * 1.6) { cal = Math.max(-300, cal - 100); note = `Weight is rising faster than planned (${perWeek.toFixed(2)} kg/wk), so base calories are 100 lower to limit fat gain.`; }
    }
    return { calibration: cal, note };
  }

  function weeksToGoal(p) {
    const t = baseTargets(p);
    const diff = Math.abs((p.targetWeightKg || p.weightKg) - p.weightKg);
    if (!t.ratePerWeek || diff < 1) return null;
    if (t.deadline) return t.deadline.etaWeeks;
    return Math.ceil(diff / t.ratePerWeek);
  }

  // ---------- exercises ----------
  // eq: bw bodyweight, kb kettlebell, db dumbbell, bb barbell, gym machine/cable, bar pull-up bar, band
  // pat: squat hinge lunge push_h push_v pull_h pull_v core carry cond arms calf mobility
  // grp: legs push pull core full cardio
  // avoid: knee back shoulder wrist
  const X = (id, name, eq, pat, reps, cue, avoid = [], met = 5) => ({ id, name, eq, pat, reps, cue, avoid, met });
  const LIB = [
    // Kettlebell
    X('kb_goblet_squat', 'Goblet Squat', 'kb', 'squat', '10-12', 'Hold the bell at your chest, elbows inside knees, sit down between your heels.', ['knee']),
    X('kb_front_squat', 'Double/Front-Rack Squat', 'kb', 'squat', '8-10', 'Bell in rack position, chest tall, knees track over toes.', ['knee', 'wrist']),
    X('kb_box_squat', 'Goblet Box Squat', 'kb', 'squat', '10-12', 'Sit back to a chair or box, pause lightly, stand up. Knee friendly.'),
    X('kb_swing', 'Kettlebell Swing', 'kb', 'hinge', '15-20', 'Hike the bell back, snap hips forward, arms are just ropes. Bell floats to chest height.', ['back'], 9),
    X('kb_deadlift', 'Kettlebell Deadlift', 'kb', 'hinge', '10-12', 'Bell between feet, push hips back, flat back, stand tall squeezing glutes.'),
    X('kb_sl_rdl', 'Single-Leg RDL', 'kb', 'hinge', '8-10/side', 'Bell in opposite hand, hinge on one leg, hips square, slow on the way down.'),
    X('kb_rev_lunge', 'Goblet Reverse Lunge', 'kb', 'lunge', '8-10/side', 'Step back, lower the back knee softly, drive through the front heel.', ['knee']),
    X('kb_step_up', 'Kettlebell Step-Up', 'kb', 'lunge', '8-10/side', 'Whole foot on the step, push through the top leg, control down.'),
    X('kb_floor_press', 'Kettlebell Floor Press', 'kb', 'push_h', '8-12/side', 'Lie on the floor, elbow at 45°, press up, pause with upper arm on floor.'),
    X('kb_press', 'Single-Arm Overhead Press', 'kb', 'push_v', '6-10/side', 'Squeeze glutes and core, press bell up close to your head, bicep by ear.', ['shoulder']),
    X('kb_push_press', 'Kettlebell Push Press', 'kb', 'push_v', '8/side', 'Small knee dip then drive the bell overhead with the legs.', ['shoulder']),
    X('kb_row', 'Single-Arm Row', 'kb', 'pull_h', '10-12/side', 'Hand on bench or knee, flat back, pull bell to your hip.'),
    X('kb_gorilla_row', 'Gorilla Row', 'kb', 'pull_h', '8-10/side', 'Wide stance hinge, bell between feet, row alternating arms.', ['back']),
    X('kb_high_pull', 'Kettlebell High Pull', 'kb', 'pull_v', '10-12', 'Swing-like hip snap, then pull elbow high and back.', ['shoulder'], 8),
    X('kb_halo', 'Kettlebell Halo', 'kb', 'mobility', '8 each way', 'Circle the bell around your head slowly, ribs down.', [], 3),
    X('kb_tgu', 'Turkish Get-Up', 'kb', 'core', '3/side', 'Slow and controlled, eyes on the bell the whole time. Go light.', ['shoulder']),
    X('kb_russian_twist', 'Kettlebell Russian Twist', 'kb', 'core', '12/side', 'Lean back slightly, rotate from the ribs, keep the bell close.', ['back']),
    X('kb_dead_bug', 'Kettlebell Dead Bug', 'kb', 'core', '8/side', 'Press bell to ceiling, low back flat, extend opposite leg slowly.'),
    X('kb_farmer', 'Kettlebell Farmer Carry', 'kb', 'carry', '40 m', 'Stand tall, shoulders down, walk with short quick steps.', [], 6),
    X('kb_suitcase', 'Suitcase Carry', 'kb', 'carry', '30 m/side', 'Bell in one hand, don\'t lean, brace your core.', [], 6),
    X('kb_thruster', 'Kettlebell Thruster', 'kb', 'cond', '10', 'Goblet squat straight into an overhead press.', ['knee', 'shoulder'], 9),
    X('kb_clean_press', 'Clean & Press', 'kb', 'cond', '6/side', 'Clean the bell to rack, then press overhead. Smooth not jerky.', ['shoulder', 'wrist'], 9),
    X('kb_sumo_hp', 'Sumo Deadlift High Pull', 'kb', 'cond', '12', 'Wide stance deadlift into a high pull to the chin.', ['shoulder'], 8),
    X('kb_curl', 'Kettlebell Curl', 'kb', 'arms', '10-12', 'Elbows pinned, curl by the horns or handle.', [], 4),
    X('kb_skull', 'Kettlebell Overhead Triceps', 'kb', 'arms', '10-12', 'Hold the bell by the horns behind your head, extend elbows.', ['shoulder'], 4),
    // Bodyweight
    X('bw_squat', 'Bodyweight Squat', 'bw', 'squat', '15-20', 'Feet shoulder-width, sit down and back, chest up.', ['knee']),
    X('bw_wall_sit', 'Wall Sit', 'bw', 'squat', '40 s', 'Back flat on the wall, knees at about 90°.'),
    X('bw_glute_bridge', 'Glute Bridge', 'bw', 'hinge', '15-20', 'Drive through heels, squeeze glutes at the top for 1 second.'),
    X('bw_sl_bridge', 'Single-Leg Glute Bridge', 'bw', 'hinge', '10-12/side', 'One foot planted, hips level.'),
    X('bw_superman', 'Superman Hold', 'bw', 'hinge', '30 s', 'Lift chest and legs off the floor, squeeze glutes.', ['back']),
    X('bw_rev_lunge', 'Reverse Lunge', 'bw', 'lunge', '10-12/side', 'Step back, both knees about 90°.', ['knee']),
    X('bw_split_squat', 'Split Squat', 'bw', 'lunge', '10/side', 'Stay in a split stance, go straight down and up.', ['knee']),
    X('bw_step_up', 'Step-Up', 'bw', 'lunge', '12/side', 'Use a sturdy step or stair.'),
    X('bw_pushup', 'Push-Up', 'bw', 'push_h', '8-15', 'Body in one line, chest to fist height off the floor.', ['wrist']),
    X('bw_incline_pushup', 'Incline Push-Up', 'bw', 'push_h', '10-15', 'Hands on a bench or table: easier than floor push-ups.'),
    X('bw_pike_pushup', 'Pike Push-Up', 'bw', 'push_v', '6-10', 'Hips high, lower head toward the floor between hands.', ['shoulder', 'wrist']),
    X('bw_dips', 'Chair/Bench Dips', 'bw', 'arms', '8-12', 'Hands on a sturdy chair, elbows back, small range.', ['shoulder']),
    X('bw_inverted_row', 'Inverted Row (table)', 'bw', 'pull_h', '8-12', 'Under a sturdy table, pull chest to the edge, body straight.'),
    X('bw_doorway_row', 'Doorway / Towel Row', 'bw', 'pull_h', '12-15', 'Hold a door frame or a towel around a pole and lean back, pull yourself in.'),
    X('bw_plank', 'Plank', 'bw', 'core', '30-45 s', 'Elbows under shoulders, squeeze glutes, don\'t sag.'),
    X('bw_side_plank', 'Side Plank', 'bw', 'core', '20-30 s/side', 'Hips high, straight line head to feet.', ['shoulder']),
    X('bw_dead_bug', 'Dead Bug', 'bw', 'core', '10/side', 'Low back pressed down, move opposite arm and leg slowly.'),
    X('bw_bird_dog', 'Bird Dog', 'bw', 'core', '10/side', 'On all fours, reach opposite arm and leg, keep hips level.'),
    X('bw_mountain', 'Mountain Climbers', 'bw', 'cond', '30 s', 'Fast knees to chest from a push-up position.', ['wrist'], 8),
    X('bw_burpee', 'Burpees', 'bw', 'cond', '8-10', 'Squat, kick back, chest down, jump up.', ['knee', 'wrist', 'back'], 10),
    X('bw_jacks', 'Jumping Jacks', 'bw', 'cond', '40 s', 'Stay light on your feet.', ['knee'], 8),
    X('bw_high_knees', 'High Knees', 'bw', 'cond', '30 s', 'Drive knees to hip height, pump arms.', ['knee'], 8),
    X('bw_marching', 'Fast March / Shadow Boxing', 'bw', 'cond', '60 s', 'Low-impact cardio: march fast or punch with a steady rhythm.', [], 5),
    X('bw_calf', 'Calf Raise', 'bw', 'calf', '15-20', 'Full stretch at the bottom, pause at the top.', [], 3),
    // Pull-up bar / bands
    X('bar_pullup', 'Pull-Up', 'bar', 'pull_v', '4-8', 'Dead hang, pull chest to bar. Use a band or jump-and-lower if needed.', ['shoulder']),
    X('bar_chinup', 'Chin-Up', 'bar', 'pull_v', '5-8', 'Palms facing you, pull chin over the bar.'),
    X('bar_hang_knee', 'Hanging Knee Raise', 'bar', 'core', '8-12', 'Hang, bring knees up without swinging.'),
    X('band_pullapart', 'Band Pull-Apart', 'band', 'pull_h', '15-20', 'Arms straight, pull the band to your chest, squeeze shoulder blades.', [], 3),
    X('band_row', 'Band Row', 'band', 'pull_h', '12-15', 'Anchor band, pull elbows back.', [], 4),
    X('band_lat_pull', 'Band Lat Pulldown', 'band', 'pull_v', '12-15', 'Anchor band high, pull elbows down to ribs.', [], 4),
    // Dumbbell
    X('db_goblet_squat', 'Dumbbell Goblet Squat', 'db', 'squat', '10-12', 'Hold one dumbbell at your chest, sit down tall.', ['knee']),
    X('db_rdl', 'Dumbbell Romanian Deadlift', 'db', 'hinge', '10-12', 'Soft knees, push hips back, dumbbells slide down your thighs.', ['back']),
    X('db_hip_thrust', 'Dumbbell Hip Thrust', 'db', 'hinge', '10-12', 'Upper back on a bench, dumbbell on hips, squeeze at top.'),
    X('db_lunge', 'Dumbbell Walking Lunge', 'db', 'lunge', '10/side', 'Long steps, upright torso.', ['knee']),
    X('db_bulgarian', 'Bulgarian Split Squat', 'db', 'lunge', '8-10/side', 'Back foot on a bench, front foot far enough forward.', ['knee']),
    X('db_bench', 'Dumbbell Bench/Floor Press', 'db', 'push_h', '8-12', 'Elbows at 45°, control down, press up.'),
    X('db_incline', 'Incline Dumbbell Press', 'db', 'push_h', '8-12', 'Bench at 30°, press up and slightly in.', ['shoulder']),
    X('db_ohp', 'Dumbbell Shoulder Press', 'db', 'push_v', '8-12', 'Seated or standing, press overhead without arching your back.', ['shoulder']),
    X('db_lateral', 'Lateral Raise', 'db', 'arms', '12-15', 'Raise to shoulder height, lead with elbows.', ['shoulder'], 4),
    X('db_row', 'One-Arm Dumbbell Row', 'db', 'pull_h', '10-12/side', 'Flat back, pull to hip.'),
    X('db_pullover', 'Dumbbell Pullover', 'db', 'pull_v', '10-12', 'Lie on a bench, lower the dumbbell behind head with slightly bent arms.', ['shoulder']),
    X('db_curl', 'Dumbbell Curl', 'db', 'arms', '10-12', 'No swinging, squeeze at the top.', [], 4),
    X('db_triceps', 'Overhead Triceps Extension', 'db', 'arms', '10-12', 'Elbows point up, lower behind your head.', ['shoulder'], 4),
    X('db_farmer', 'Dumbbell Farmer Carry', 'db', 'carry', '40 m', 'Heavy dumbbells, tall posture.', [], 6),
    X('db_calf', 'Dumbbell Calf Raise', 'db', 'calf', '12-15', 'Hold dumbbells, full range.', [], 3),
    // Barbell / gym
    X('bb_squat', 'Barbell Back Squat', 'bb', 'squat', '5-8', 'Brace, sit down between hips, drive up.', ['knee', 'back'], 6),
    X('bb_zercher', 'Zercher Squat', 'bb', 'squat', '6-8', 'Deadlift the bar, rest it in your elbow creases, squat down. No rack needed.', ['knee', 'back'], 6),
    X('bb_clean_fsq', 'Clean + Front Squat', 'bb', 'squat', '5-6', 'Clean the bar from the floor to your shoulders, then front squat. No rack needed.', ['knee', 'wrist'], 7),
    X('bb_front_squat', 'Barbell Front Squat', 'bb', 'squat', '6-8', 'Bar on front of shoulders, elbows high, sit straight down.', ['knee', 'wrist'], 6),
    X('bb_box_squat', 'Barbell Box Squat', 'bb', 'squat', '6-8', 'Sit back to a box, pause, drive up. Easier on the knees.', ['back'], 6),
    X('bb_rev_lunge', 'Barbell Reverse Lunge', 'bb', 'lunge', '8/side', 'Bar on back, step back, keep torso tall.', ['knee'], 6),
    X('bb_split_squat', 'Barbell Split Squat', 'bb', 'lunge', '8/side', 'Static split stance, lower straight down.', ['knee'], 6),
    X('bb_step_up', 'Barbell Step-Up', 'bb', 'lunge', '8/side', 'Low box, drive through the top leg.', [], 6),
    X('bb_good_morning', 'Good Morning', 'bb', 'hinge', '8-10', 'Light bar on back, soft knees, hinge until hamstrings stretch.', ['back'], 5),
    X('bb_glute_bridge', 'Barbell Glute Bridge', 'bb', 'hinge', '10-12', 'Bar on hips (use a pad), squeeze at the top.', [], 5),
    X('bb_row', 'Barbell Bent-Over Row', 'bb', 'pull_h', '8-10', 'Hinge to 45°, pull the bar to your belly button.', ['back'], 6),
    X('bb_pendlay', 'Pendlay Row', 'bb', 'pull_h', '6-8', 'Flat back, row from the floor each rep.', ['back'], 6),
    X('bb_floor_press', 'Barbell Floor Press', 'bb', 'push_h', '6-10', 'Lie on the floor, lower until elbows touch, press.', [], 5),
    X('bb_push_press', 'Barbell Push Press', 'bb', 'push_v', '6-8', 'Small knee dip, drive the bar overhead.', ['shoulder', 'back'], 6),
    X('bb_landmine', 'Landmine Press', 'bb', 'push_v', '8-10/side', 'One end of the bar in a corner, press up and forward. Shoulder friendly.', [], 5),
    X('bb_curl', 'Barbell Curl', 'bb', 'arms', '8-12', 'Elbows by your sides, no swinging.', ['wrist'], 4),
    X('bb_cgbp', 'Close-Grip Bench / Floor Press', 'bb', 'arms', '8-10', 'Hands shoulder-width, elbows tucked: triceps focus.', ['wrist'], 5),
    X('bb_skull', 'Barbell Skull Crusher', 'bb', 'arms', '10-12', 'Lower bar to forehead slowly, elbows still.', ['wrist'], 4),
    X('bb_rollout', 'Barbell Ab Rollout', 'bb', 'core', '6-10', 'From knees, roll the bar out, ribs down, pull back with abs.', ['back'], 5),
    X('bb_landmine_rot', 'Landmine Rotation', 'bb', 'core', '8/side', 'Arms straight, rotate the bar side to side from your hips.', ['back'], 5),
    X('bb_calf', 'Barbell Calf Raise', 'bb', 'calf', '12-15', 'Bar on back, full stretch, pause at top.', [], 3),
    X('bb_thruster', 'Barbell Thruster', 'bb', 'cond', '8', 'Front squat straight into an overhead press.', ['knee', 'shoulder'], 9),
    X('bb_complex', 'Barbell Complex', 'bb', 'cond', '6 each', 'Light bar: 6 deadlifts, 6 rows, 6 cleans, 6 presses, no rest.', ['back'], 9),
    X('bb_farmer', 'Barbell Suitcase Carry', 'bb', 'carry', '20 m/side', 'Hold the bar in the middle, one side, walk tall.', [], 6),
    X('db_step_up', 'Dumbbell Step-Up', 'db', 'lunge', '10/side', 'Whole foot on the step, drive up.', [], 5),
    X('db_goblet_box', 'Dumbbell Box Squat', 'db', 'squat', '10-12', 'Sit back to a chair, stand up. Knee friendly.', [], 5),
    X('db_renegade', 'Renegade Row', 'db', 'core', '8/side', 'Plank on dumbbells, row one side at a time, hips square.', ['wrist'], 6),
    X('db_thruster', 'Dumbbell Thruster', 'db', 'cond', '10', 'Squat with dumbbells at shoulders, press overhead as you stand.', ['knee', 'shoulder'], 9),
    X('db_snatch', 'Single-Arm Dumbbell Snatch', 'db', 'cond', '8/side', 'Hinge, explode up and punch the dumbbell overhead.', ['shoulder', 'back'], 9),
    X('gym_leg_press', 'Leg Press', 'gym', 'squat', '10-12', 'Feet mid-platform, don\'t lock knees.', [], 5),
    X('bb_deadlift', 'Barbell Deadlift', 'bb', 'hinge', '5', 'Bar over mid-foot, flat back, push the floor away.', ['back'], 6),
    X('bb_rdl', 'Barbell RDL', 'bb', 'hinge', '8-10', 'Hips back, bar close to legs.', ['back'], 6),
    X('gym_leg_curl', 'Leg Curl Machine', 'gym', 'hinge', '10-12', 'Slow lowering.', [], 4),
    X('gym_hip_thrust', 'Barbell Hip Thrust', 'bb', 'hinge', '8-12', 'Chin tucked, full hip extension.', [], 5),
    X('bb_bench', 'Barbell Bench Press', 'bb', 'push_h', '6-8', 'Shoulder blades back, bar to lower chest.', ['shoulder'], 5),
    X('gym_chest_press', 'Chest Press Machine', 'gym', 'push_h', '10-12', 'Handles at chest height, press smoothly.', [], 5),
    X('bb_ohp', 'Barbell Overhead Press', 'bb', 'push_v', '6-8', 'Glutes tight, press bar straight up.', ['shoulder', 'back'], 5),
    X('gym_lat_pd', 'Lat Pulldown', 'gym', 'pull_v', '10-12', 'Pull to upper chest, elbows down.', [], 5),
    X('gym_cable_row', 'Seated Cable Row', 'gym', 'pull_h', '10-12', 'Chest up, pull to your belly.', [], 5),
    X('gym_face_pull', 'Face Pull', 'gym', 'pull_h', '15', 'Rope to eyes, elbows high.', [], 4),
    X('gym_pushdown', 'Triceps Pushdown', 'gym', 'arms', '12-15', 'Elbows pinned.', [], 4),
    X('gym_leg_ext', 'Leg Extension', 'gym', 'squat', '12-15', 'Slow and controlled.', ['knee'], 4),
    X('gym_calf', 'Calf Raise Machine', 'gym', 'calf', '12-15', 'Full stretch, pause at top.', [], 3),
    X('gym_incline_walk', 'Incline Treadmill Walk', 'gym', 'cond', '10 min', 'Incline 8–12%, brisk pace, don\'t hold the rails.', [], 6),
    // Mobility (bodyweight)
    X('mob_catcow', 'Cat-Cow', 'bw', 'mobility', '10', 'Move slowly through the spine.', [], 2.5),
    X('mob_wgs', 'World\'s Greatest Stretch', 'bw', 'mobility', '5/side', 'Lunge, elbow to instep, rotate and reach up.', [], 2.5),
    X('mob_hipflexor', 'Hip Flexor Stretch', 'bw', 'mobility', '40 s/side', 'Half-kneel, squeeze glute of back leg.', [], 2),
    X('mob_thoracic', 'Thoracic Rotations', 'bw', 'mobility', '8/side', 'On all fours, hand behind head, rotate open.', [], 2),
    X('mob_hamstring', 'Hamstring Stretch', 'bw', 'mobility', '40 s/side', 'Gentle hold, breathe out.', [], 2),
    X('mob_child', 'Child\'s Pose Breathing', 'bw', 'mobility', '60 s', 'Slow breaths into your back.', [], 2),
    X('mob_9090', '90/90 Hip Switches', 'bw', 'mobility', '8/side', 'Sit tall, rotate knees side to side.', [], 2)
  ];
  const BY_ID = {}; LIB.forEach(e => BY_ID[e.id] = e);

  const PAT_GROUP = { squat: 'legs', hinge: 'legs', lunge: 'legs', calf: 'legs', push_h: 'push', push_v: 'push', pull_h: 'pull', pull_v: 'pull', arms: 'arms', core: 'core', carry: 'full', cond: 'full', mobility: 'none' };

  const TEMPLATES = {
    full:  { title: 'Full Body', slots: ['squat', 'hinge', 'push_h', 'pull_h', 'push_v|lunge', 'core', 'carry|cond'] },
    upper: { title: 'Upper Body', slots: ['push_h', 'pull_h', 'push_v', 'pull_v|pull_h', 'arms', 'core', 'arms'] },
    lower: { title: 'Lower Body + Core', slots: ['squat', 'hinge', 'lunge', 'calf|hinge', 'core', 'core'] },
    push:  { title: 'Push (Chest, Shoulders, Triceps)', slots: ['push_h', 'push_v', 'push_h', 'arms', 'core', 'arms'] },
    pull:  { title: 'Pull (Back, Biceps)', slots: ['pull_v|pull_h', 'pull_h', 'hinge', 'arms', 'core', 'carry'] },
    legs:  { title: 'Legs', slots: ['squat', 'hinge', 'lunge', 'calf', 'core', 'squat'] },
    cond:  { title: 'Conditioning + Core', slots: ['cond', 'cond', 'core', 'cond', 'core', 'carry|cond'] },
    mobility: { title: 'Mobility & Recovery', slots: ['mobility', 'mobility', 'mobility', 'mobility', 'mobility', 'mobility'] }
  };
  const TEMPLATE_GROUPS = {
    full: ['legs', 'push', 'pull'], upper: ['push', 'pull'], lower: ['legs'], push: ['push'], pull: ['pull'], legs: ['legs'], cond: [], mobility: []
  };

  function splitFor(days) {
    if (days <= 3) return ['full'];
    if (days === 4) return ['upper', 'lower'];
    if (days === 5) return ['upper', 'lower', 'full'];
    return ['push', 'pull', 'legs'];
  }

  function availableEq(p, mode) {
    const e = p.equipment || {};
    const extra = (e.pullupBar ? ['bar'] : []).concat(e.bands ? ['band'] : []);
    if (mode === 'kettlebell') return ['kb', 'bw'].concat(extra);
    if (mode === 'bodyweight') return ['bw'].concat(extra);
    if (mode === 'dumbbell') return ['db', 'bw'].concat(extra);
    if (mode === 'barbell') return ['bb', 'bw'].concat(extra);
    if (mode === 'gym') return ['gym', 'bb', 'db', 'bw', 'bar', 'kb'];
    const list = ['bw'];
    if (e.kettlebell) list.push('kb');
    if (e.dumbbells) list.push('db');
    if (e.pullupBar) list.push('bar');
    if (e.bands) list.push('band');
    if (e.barbell) list.push('bb');
    if (mode !== 'home' && e.gym) list.push('gym', 'bb', 'db', 'bar');
    return Array.from(new Set(list));
  }

  // Parse "12, 16 kg" / "5-20 kg" into numbers.
  function parseWeights(str) {
    const nums = String(str || '').match(/\d+(\.\d+)?/g);
    return nums ? nums.map(Number).sort((a, b) => a - b) : [];
  }
  // Suggest which bell / dumbbell to use for an exercise.
  function suggestLoad(p, ex) {
    const e = p.equipment || {};
    const heavy = ['squat', 'hinge', 'carry', 'lunge'].includes(ex.pat);
    if (ex.eq === 'kb') {
      const w = parseWeights(e.kbWeights); if (!w.length) return '';
      if (w.length === 1) return w[0] + ' kg';
      return (heavy || ex.pat === 'cond' && /swing|sumo/i.test(ex.name) ? w[w.length - 1] : w[0]) + ' kg';
    }
    if (ex.eq === 'db') {
      const w = parseWeights(e.dbWeights); if (!w.length) return '';
      if (w.length === 1) return w[0] + ' kg each';
      const lo = w[0], hi = w[w.length - 1];
      const pick = heavy ? hi : ex.pat === 'arms' ? Math.round(lo + (hi - lo) * 0.3) : Math.round(lo + (hi - lo) * 0.6);
      return pick + ' kg each';
    }
    return '';
  }

  function injuryList(p) {
    const i = p.injuries || {};
    // Map every body area to the exercise-avoid tags used in the library.
    const map = { knee: ['knee'], ankle: ['knee'], hip: ['knee', 'back'], back: ['back'], neck: ['shoulder', 'back'], shoulder: ['shoulder'], elbow: ['wrist'], wrist: ['wrist'] };
    const out = new Set();
    Object.keys(i).forEach(k => { if (i[k]) (map[k] || []).forEach(x => out.add(x)); });
    return Array.from(out);
  }

  // Equipment preference ranking for a mode: first = primary.
  function eqRank(mode, eqs) {
    const pref = mode === 'kettlebell' ? ['kb', 'bw', 'bar', 'band']
      : mode === 'dumbbell' ? ['db', 'bw', 'bar', 'band']
      : mode === 'barbell' ? ['bb', 'bw', 'bar', 'band']
      : mode === 'home' ? ['kb', 'db', 'bb', 'bar', 'band', 'bw']
      : mode === 'gym' ? ['bb', 'gym', 'db', 'bar', 'kb', 'bw']
      : mode === 'bodyweight' ? ['bw', 'bar', 'band']
      : ['bb', 'gym', 'kb', 'db', 'bar', 'band', 'bw'];
    return pref.filter(x => eqs.includes(x));
  }

  // Need a bench or squat rack: skipped at home unless you have them.
  const NEEDS_BENCH = new Set(['bb_bench', 'db_incline', 'db_hip_thrust', 'db_bulgarian', 'gym_hip_thrust', 'db_pullover', 'bb_squat', 'bb_front_squat', 'bb_box_squat', 'bb_rev_lunge', 'bb_split_squat', 'bb_step_up', 'bb_good_morning', 'bb_calf']);
  let NO_BENCH = false;
  function pickExercise(pattern, eqs, rank, avoid, used, rnd, history, mixOk) {
    let cands = LIB.filter(e => e.pat === pattern && eqs.includes(e.eq) && !used.has(e.id) && !e.avoid.some(a => avoid.includes(a)) && !(NO_BENCH && NEEDS_BENCH.has(e.id)));
    if (!cands.length) return null;
    // Prefer the highest ranked equipment available for this pattern
    const bestRank = Math.min(...cands.map(c => rank.indexOf(c.eq) < 0 ? 99 : rank.indexOf(c.eq)));
    let top = cands.filter(c => (rank.indexOf(c.eq) < 0 ? 99 : rank.indexOf(c.eq)) === bestRank);
    // Mix in the rest occasionally for variety
    if (mixOk && rnd() < mixOk) top = cands;
    // Prefer exercises not done in the last few sessions
    const recent = new Set((history || []).slice(-2).flat());
    const fresh = top.filter(c => !recent.has(c.id));
    const pool = fresh.length ? fresh : top;
    return pool[Math.floor(rnd() * pool.length)];
  }

  function setsRepsFor(ex, goal, slotIndex) {
    const main = slotIndex < 2;
    let sets = 3, rest = 60;
    if (ex.pat === 'mobility') { sets = 2; rest = 15; }
    else if (ex.pat === 'cond') { sets = 3; rest = 30; }
    else if (ex.pat === 'carry') { sets = 3; rest = 45; }
    else if (goal === 'gain') { sets = main ? 4 : 3; rest = main ? 120 : 75; }
    else if (goal === 'lose') { sets = 3; rest = main ? 75 : 45; }
    else { sets = main ? 4 : 3; rest = main ? 90 : 60; }
    return { sets, reps: ex.reps, rest };
  }

  // Build a session.
  // opts: {type: template key, mode: 'auto'|'kettlebell'|'bodyweight'|'dumbbell'|'gym', minutes, seed, history:[[ids],...], goal, light}
  function buildSession(p, opts) {
    const type = opts.type || 'full';
    const tpl = TEMPLATES[type];
    const mode = opts.mode || 'auto';
    const eqs = availableEq(p, mode);
    const rank = eqRank(mode, eqs);
    const avoid = injuryList(p);
    const rnd = seeded(opts.seed || 'x');
    const eqp = p.equipment || {};
    NO_BENCH = !(eqp.bench && eqp.rack) && !(eqp.gym && mode !== 'home' && (mode === 'gym' || mode === 'auto' || p.trainWhere !== 'home'));
    const minutes = opts.minutes || p.sessionMin || 45;
    const nEx = type === 'mobility' ? 6 : minutes <= 25 ? 4 : minutes <= 35 ? 5 : minutes <= 50 ? 6 : 7;
    const used = new Set();
    const exercises = [];
    const slots = tpl.slots.slice(0, nEx);
    slots.forEach((slot, i) => {
      const options = slot.split('|');
      let ex = null;
      for (const pat of options.sort(() => rnd() - 0.5)) {
        ex = pickExercise(pat, eqs, rank, avoid, used, rnd, opts.history, mode === 'home' ? 0.5 : mode === 'auto' ? 0.25 : 0);
        if (ex) break;
      }
      if (!ex) ex = pickExercise('core', eqs, rank, avoid, used, rnd, opts.history) || pickExercise('mobility', ['bw'], ['bw'], avoid, used, rnd);
      if (!ex) return;
      used.add(ex.id);
      const sr = setsRepsFor(ex, opts.goal || goalOf(p), i);
      if (opts.light) { sr.sets = Math.max(2, sr.sets - 1); }
      exercises.push({ id: ex.id, name: ex.name, eq: ex.eq, pat: ex.pat, cue: ex.cue, sets: sr.sets, reps: sr.reps, rest: sr.rest, load: suggestLoad(p, ex), done: [] });
    });
    if (opts.finisher && type !== 'mobility' && type !== 'cond') {
      const f = pickExercise('cond', eqs, rank, avoid, used, rnd, opts.history) || pickExercise('cond', ['bw'], ['bw'], avoid, used, rnd);
      if (f) exercises.push({ id: f.id, name: f.name + ' (finisher)', eq: f.eq, pat: f.pat, cue: f.cue + ' Go hard: 40 s on, 20 s off.', sets: 4, reps: '40 s', rest: 20, done: [] });
    }
    // Warm-up and finisher
    const warmup = type === 'mobility' ? null : 'Warm-up 5 min: march or jog in place, 10 arm circles, 10 hip hinges, 10 bodyweight squats' + (mode === 'kettlebell' || eqs.includes('kb') ? ', 1 round of halos.' : '.');
    const met = exercises.length ? exercises.reduce((a, e) => a + (BY_ID[e.id] ? BY_ID[e.id].met : 5), 0) / exercises.length : 4;
    const modeLabel = { kettlebell: 'Kettlebell', bodyweight: 'Bodyweight', dumbbell: 'Dumbbell', barbell: 'Barbell', gym: 'Gym', home: 'Home' }[mode];
    return {
      type, mode, title: (modeLabel ? modeLabel + ' ' : '') + tpl.title + (opts.light ? ' (light)' : ''),
      minutes, warmup, exercises, met: +met.toFixed(1),
      groups: TEMPLATE_GROUPS[type] || [], source: opts.source || 'plan'
    };
  }

  function cardioSession(p, minutes, kind) {
    const avoid = injuryList(p);
    const walk = { id: 'walk', name: kind === 'walk' ? 'Brisk Walk' : 'Brisk Walk / Easy Cycle', eq: 'bw', pat: 'cardio', cue: 'Pace where you can talk but not sing.', sets: 1, reps: minutes + ' min', rest: 0, done: [] };
    return { type: 'cardio', mode: 'auto', title: kind === 'walk' ? 'Active Recovery Walk' : 'Cardio', minutes, warmup: null, exercises: [walk], met: 4.3, groups: [], source: 'plan', avoid };
  }

  // Est. kcal burned by a session for a given body weight.
  function sessionKcal(session, kg) {
    if (!session) return 0;
    const frac = session.completed ? 1 : session.exercises && session.exercises.length
      ? session.exercises.reduce((a, e) => a + (e.done || []).filter(Boolean).length, 0) / Math.max(1, session.exercises.reduce((a, e) => a + e.sets, 0))
      : 0;
    return Math.round(session.met * kg * (session.minutes / 60) * frac);
  }

  // Decide today's planned session from history.
  // past: array of {date, workout} for the previous ~10 days (oldest first). state: {rotation index}
  function planDay(p, key, past, state) {
    const split = splitFor(p.trainDays || 3);
    const rot = (state && state.rotation) || 0;
    const last7 = past.filter(d => daysBetween(d.date, key) <= 6 && daysBetween(d.date, key) >= 1);
    const doneSessions = last7.filter(d => d.workout && d.workout.completed && d.workout.type !== 'cardio' && d.workout.type !== 'mobility' && d.workout.type !== 'rest');
    const y = past.find(d => daysBetween(d.date, key) === 1);
    const y2 = past.find(d => daysBetween(d.date, key) === 2);
    const yDone = y && y.workout && y.workout.completed && TEMPLATE_GROUPS[y.workout.type] && TEMPLATE_GROUPS[y.workout.type].length;
    const y2Done = y2 && y2.workout && y2.workout.completed && TEMPLATE_GROUPS[y2.workout.type] && TEMPLATE_GROUPS[y2.workout.type].length;
    const note = [];
    const minutes = p.sessionMin || 45;
    const push = baseTargets(p).push;
    const walkMin = push === 'high' ? 45 : push === 'medium' ? 40 : 30;
    const history = past.map(d => d.workout && d.workout.exercises ? d.workout.exercises.map(e => e.id) : []).filter(a => a.length);
    const yMissed = y && y.workout && y.workout.source === 'plan' && !y.workout.completed && TEMPLATE_GROUPS[y.workout.type] && TEMPLATE_GROUPS[y.workout.type].length;

    // Weekly volume reached → recovery
    if (doneSessions.length >= (p.trainDays || 3)) {
      note.push(`You've done ${doneSessions.length} sessions in the last 7 days, which meets your weekly goal. Today is active recovery.`);
      const s = cardioSession(p, walkMin, 'walk'); s.type = 'cardio'; s.note = note; return { session: s, rotation: rot };
    }
    // Two hard days in a row → rest (unless 6-day plan)
    if (yDone && y2Done && (p.trainDays || 3) < 6) {
      note.push('You trained the last two days, so today is mobility and an easy walk to recover.');
      const s = buildSession(p, { type: 'mobility', seed: key, minutes: 20, history }); s.note = note; return { session: s, rotation: rot };
    }
    let type = split[rot % split.length];
    if (yMissed) note.push(`Yesterday's ${y.workout.title} was missed, so it's moved to today.`), type = y.workout.type;
    // Recovery-aware: avoid hitting the same groups trained yesterday
    if (yDone) {
      const yg = TEMPLATE_GROUPS[y.workout.type] || [];
      const overlap = (TEMPLATE_GROUPS[type] || []).filter(g => yg.includes(g));
      if (overlap.length) {
        const alt = split.concat(['upper', 'lower', 'cond']).find(t => !(TEMPLATE_GROUPS[t] || []).some(g => yg.includes(g)) && ((p.trainDays || 3) > 3 || t === 'cond'));
        if (alt) {
          note.push(`Yesterday's ${y.workout.title} worked ${overlap.join(' & ')}, so today switches to ${TEMPLATES[alt].title}.`);
          type = alt;
        } else {
          note.push(`Yesterday's ${y.workout.title} worked ${overlap.join(' & ')}, so today is a light ${TEMPLATES[type].title}.`);
          const s = buildSession(p, { type, seed: key, minutes, history, light: true }); s.note = note; return { session: s, rotation: rot, advances: true };
        }
      }
    }
    // Low-frequency plans: rest days between full-body sessions
    if ((p.trainDays || 3) <= 3 && yDone) {
      note.push('Rest day between full-body sessions. Go for a walk and hit your step target.');
      const s = cardioSession(p, walkMin, 'walk'); s.note = note; return { session: s, rotation: rot };
    }
    const s = buildSession(p, { type, seed: key, minutes, history, finisher: push !== 'normal' });
    if (push !== 'normal') note.push(`To reach your target on time, this session ends with a ${push === 'high' ? '10' : '6'}-minute fat-burning finisher.`);
    s.note = note;
    return { session: s, rotation: rot, advances: type === split[rot % split.length] };
  }

  // Overload suggestions from exercise logs.
  function overloadHint(exId, log /* [{date, sets:[{kg,reps}]}] */, targetReps) {
    if (!log || !log.length) return null;
    const last = log[log.length - 1];
    const top = String(targetReps || '').match(/(\d+)(?:-(\d+))?/);
    const hi = top ? +(top[2] || top[1]) : null;
    const sets = (last.sets || []).filter(s => s && s.reps);
    if (!sets.length) return null;
    const kg = Math.max(...sets.map(s => +s.kg || 0));
    const minReps = Math.min(...sets.map(s => +s.reps || 0));
    let hint = `Last time (${last.date}): ${sets.map(s => (s.kg ? s.kg + 'kg×' : '') + s.reps).join(', ')}.`;
    if (hi && minReps >= hi) hint += kg ? ' You hit the top of the range on every set, so go heavier today.' : ' You hit the top of the range on every set, so add 2 reps or a harder variation.';
    else hint += ' Try to beat at least one set.';
    return hint;
  }

  function stepsInfo(steps, p) {
    const strideM = (p.heightCm || 170) * 0.415 / 100;
    const km = steps * strideM / 1000;
    const kcal = Math.round(steps * 0.04 * (p.weightKg || 70) / 70);
    return { km: +km.toFixed(2), kcal };
  }

  // Which body area to train today with a chosen piece of equipment.
  // Prefers today's planned focus, but avoids muscle groups trained yesterday or the day before.
  function suggestFocus(p, key, past, plannedType) {
    const y = past.find(d => daysBetween(d.date, key) === 1);
    const y2 = past.find(d => daysBetween(d.date, key) === 2);
    const hit = w => (w && w.completed && TEMPLATE_GROUPS[w.type]) ? TEMPLATE_GROUPS[w.type] : [];
    const recent = hit(y && y.workout), older = hit(y2 && y2.workout);
    const strength = ['full', 'upper', 'lower', 'push', 'pull', 'legs'];
    const name = t => TEMPLATES[t].title.toLowerCase();
    let type = strength.includes(plannedType) ? plannedType : 'full';
    const clash = t => (TEMPLATE_GROUPS[t] || []).filter(g => recent.includes(g));
    if (clash(type).length) {
      const alt = ['upper', 'lower', 'push', 'pull', 'legs', 'cond'].find(t => !clash(t).length && !(TEMPLATE_GROUPS[t] || []).some(g => older.includes(g) && t !== 'cond'))
        || ['upper', 'lower', 'cond'].find(t => !clash(t).length) || 'cond';
      return { type: alt, reason: `Yesterday worked ${clash(type).join(' & ')}, so today focuses on ${name(alt)}.` };
    }
    return { type, reason: plannedType && strength.includes(plannedType) ? `Today's plan was ${name(type)}, so it stays that way with your chosen equipment.` : `Muscles are fresh, so today is ${name(type)}.` };
  }

  // Replace one exercise with another for the same movement using the same equipment.
  function swapExercise(p, session, idx) {
    const cur = session.exercises[idx]; if (!cur) return null;
    const eqs = availableEq(p, session.mode && session.mode !== 'ai' ? session.mode : 'auto');
    const avoid = injuryList(p), used = new Set(session.exercises.map(x => x.id));
    const tried = new Set(cur.swapped || []); tried.add(cur.id);
    let c = LIB.filter(e => e.pat === cur.pat && eqs.includes(e.eq) && !used.has(e.id) && !tried.has(e.id) && !e.avoid.some(a => avoid.includes(a)));
    if (!c.length) c = LIB.filter(e => e.pat === cur.pat && eqs.includes(e.eq) && !used.has(e.id) && !e.avoid.some(a => avoid.includes(a)));
    if (!c.length) return null;
    const ex = c[Math.floor(Math.random() * c.length)];
    return { id: ex.id, name: ex.name, eq: ex.eq, pat: ex.pat, cue: ex.cue, sets: cur.sets, reps: ex.reps, rest: cur.rest, load: suggestLoad(p, ex), done: [], swapped: Array.from(tried) };
  }

  const API = { swapExercise, suggestFocus, parseWeights, suggestLoad, deadlineInfo, rateCap, clamp, dateKey, addDays, daysBetween, seeded, bmi, bmr, goalOf, baseTargets, adaptedTargets, dayTotals, calibrate, weeksToGoal, LIB, BY_ID, TEMPLATES, splitFor, buildSession, cardioSession, planDay, sessionKcal, overloadHint, stepsInfo, availableEq, PAT_GROUP };
  if (typeof module !== 'undefined' && module.exports) module.exports = API; else root.Engine = API;
})(typeof window !== 'undefined' ? window : this);

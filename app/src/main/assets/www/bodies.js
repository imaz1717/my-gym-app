/* Original body-type illustrations (front view) drawn as SVG. Indian skin tone, male and female variants. */
(function (root) {
  'use strict';
  const TYPES = {
    // current
    slim:       { label: 'Slim',          sub: 'Thin, little muscle or fat',  sh: 16.5, chest: 13.5, waist: 11,  hip: 13,  arm: 3.1, thigh: 5.8, belly: 0, def: 0,   soft: 0 },
    average:    { label: 'Average',       sub: 'Normal build, a bit soft',    sh: 19,   chest: 16,   waist: 15,  hip: 16,  arm: 4,   thigh: 7.4, belly: 1, def: 0,   soft: 0.3 },
    skinnyfat:  { label: 'Skinny-fat',    sub: 'Thin arms, soft belly',       sh: 17,   chest: 15,   waist: 16.5,hip: 16.5,arm: 3.4, thigh: 7,   belly: 3, def: 0,   soft: 0.6 },
    stocky:     { label: 'Stocky',        sub: 'Strong but with some fat',    sh: 23,   chest: 21,   waist: 19.5,hip: 18.5,arm: 5.6, thigh: 9.2, belly: 2.5, def: 0.15, soft: 0.4 },
    overweight: { label: 'Overweight',    sub: 'Belly and fat on the body',   sh: 22,   chest: 21,   waist: 23,  hip: 21,  arm: 5.6, thigh: 10,  belly: 5, def: 0,   soft: 0.8 },
    obese:      { label: 'Obese',         sub: 'Lot of fat, large belly',     sh: 24,   chest: 24,   waist: 28,  hip: 25,  arm: 7,   thigh: 12,  belly: 8, def: 0,   soft: 1 },
    // targets
    lean:       { label: 'Lean & toned',  sub: 'Slim with visible abs',       sh: 19.5, chest: 16.5, waist: 12.5,hip: 14,  arm: 3.9, thigh: 7,   belly: 0, def: 0.6, soft: 0 },
    athletic:   { label: 'Athletic',      sub: 'V-shape, fit and strong',     sh: 22.5, chest: 19,   waist: 13.5,hip: 15,  arm: 4.9, thigh: 8.2, belly: 0, def: 0.85, soft: 0 },
    muscular:   { label: 'Muscular',      sub: 'Big, broad and strong',       sh: 25.5, chest: 22.5, waist: 15.5,hip: 16.5,arm: 6.4, thigh: 9.8, belly: 0, def: 1,   soft: 0 },
    healthy:    { label: 'Fit & healthy', sub: 'Light, active, no belly',     sh: 20,   chest: 17,   waist: 14.5,hip: 15.5,arm: 4.2, thigh: 7.6, belly: 0, def: 0.25, soft: 0 }
  };
  const CURRENT = ['slim', 'average', 'skinnyfat', 'stocky', 'overweight', 'obese'];
  const TARGET = ['lean', 'athletic', 'muscular', 'healthy'];

  const SKIN = '#b5774d', SHADE = '#8a5434', HAIR = '#1d1512';

  function svg(type, sex) {
    const t0 = TYPES[type] || TYPES.average;
    const f = sex === 'f';
    const t = Object.assign({}, t0);
    if (f) { t.sh *= 0.86; t.chest *= 0.9; t.waist *= 0.92; t.hip *= 1.14; t.arm *= 0.82; t.thigh *= 1.05; t.def *= 0.6; }
    const c = 50, n = v => v.toFixed(1);
    const L = x => n(c - x), R = x => n(c + x);
    const wb = t.waist + t.belly * 0.6;
    // torso outline
    const torso = `M${L(5)},39 C${L(8)},44 ${L(t.sh - 3)},44 ${L(t.sh)},48 C${L(t.sh + 1)},52 ${L(t.chest)},55 ${L(t.chest)},61
      C${L(t.chest)},74 ${L(wb + 0.5)},84 ${L(wb)},95 C${L(wb - 0.5)},104 ${L(t.hip)},106 ${L(t.hip)},116 L${R(t.hip)},116
      C${R(t.hip)},106 ${R(wb - 0.5)},104 ${R(wb)},95 C${R(wb + 0.5)},84 ${R(t.chest)},74 ${R(t.chest)},61
      C${R(t.chest)},55 ${R(t.sh + 1)},52 ${R(t.sh)},48 C${R(t.sh - 3)},44 ${R(8)},44 ${R(5)},39 Z`;
    // arms
    const side = Math.max(t.chest, wb, t.hip);
    const arm = s => {
      const sx = c + s * (t.sh - t.arm * 0.5), ex = c + s * (side + t.arm + 1.5), wx = c + s * (Math.max(wb, t.hip) + t.arm + 3);
      const up = t.arm * 2 * (1 + t.def * 0.22);
      return `<path d="M${n(sx)},51 Q${n(c + s * (side + t.arm))},70 ${n(ex)},88" stroke="${SKIN}" stroke-width="${n(up)}" stroke-linecap="round" fill="none"/>
        <path d="M${n(ex)},88 L${n(wx)},118" stroke="${SKIN}" stroke-width="${n(t.arm * 1.7)}" stroke-linecap="round" fill="none"/>
        <ellipse cx="${n(wx + s * 0.5)}" cy="122" rx="${n(t.arm * 0.95)}" ry="${n(t.arm * 1.2)}" fill="${SKIN}"/>
        ${t.def > 0.3 ? `<path d="M${n(c + s * (side + t.arm * 0.2))},62 Q${n(c + s * (side + t.arm * 1.4))},70 ${n(c + s * (side + t.arm + 0.5))},80" stroke="${SHADE}" stroke-width="0.6" opacity="${t.def * 0.7}" fill="none"/>` : ''}`;
    };
    // legs
    const leg = s => {
      const hx = c + s * t.hip * 0.5, kx = c + s * Math.max(4.5, t.hip * 0.42), ax = c + s * Math.max(4, t.hip * 0.36);
      return `<path d="M${n(hx)},118 L${n(kx)},158" stroke="${SKIN}" stroke-width="${n(t.thigh * 2)}" stroke-linecap="round"/>
        <path d="M${n(kx)},158 L${n(ax)},188" stroke="${SKIN}" stroke-width="${n(t.thigh * 1.35)}" stroke-linecap="round"/>
        <ellipse cx="${n(ax + s * 2.5)}" cy="192" rx="${n(t.thigh * 0.75 + 1.5)}" ry="3" fill="${SHADE}"/>`;
    };
    const shorts = `<path d="M${L(t.hip + 1)},106 L${R(t.hip + 1)},106 L${R(t.hip + 2.5)},${f ? 132 : 140} L${R(1.5)},${f ? 132 : 140} L${n(c)},126 L${L(1.5)},${f ? 132 : 140} L${L(t.hip + 2.5)},${f ? 132 : 140} Z" fill="${f ? '#3a2b55' : '#2b3a55'}"/>`;
    // belly / softness
    let soft = '';
    if (t.belly >= 2) soft += `<path d="M${L(wb * 0.78)},${n(96 + t.belly * 0.6)} Q${n(c)},${n(103 + t.belly * 1.5)} ${R(wb * 0.78)},${n(96 + t.belly * 0.6)}" stroke="${SHADE}" stroke-width="0.9" fill="none" opacity=".8"/>`;
    if (t.belly >= 4) soft += `<path d="M${L(t.chest * 0.75)},${n(72 + t.belly * 0.2)} Q${L(t.chest * 0.3)},${n(78 + t.belly * 0.3)} ${n(c - 2)},${n(73 + t.belly * 0.2)} M${R(t.chest * 0.75)},${n(72 + t.belly * 0.2)} Q${R(t.chest * 0.3)},${n(78 + t.belly * 0.3)} ${n(c + 2)},${n(73 + t.belly * 0.2)}" stroke="${SHADE}" stroke-width="0.7" fill="none" opacity=".6"/>`;
    if (t.belly > 0) soft += `<ellipse cx="${n(c)}" cy="${n(92 + t.belly * 0.5)}" rx="0.9" ry="1.2" fill="${SHADE}"/>`;
    else soft += `<ellipse cx="${n(c)}" cy="94" rx="0.7" ry="1" fill="${SHADE}"/>`;
    // muscle definition
    let def = '';
    if (t.def > 0 && !f) {
      const o = n(t.def);
      def += `<g stroke="${SHADE}" fill="none" opacity="${o}" stroke-width="0.8">
        <path d="M${L(t.chest * 0.85)},64 Q${L(t.chest * 0.45)},${n(73 + t.def)} ${n(c - 1)},68"/><path d="M${R(t.chest * 0.85)},64 Q${R(t.chest * 0.45)},${n(73 + t.def)} ${n(c + 1)},68"/>
        <path d="M${n(c)},72 L${n(c)},104"/>
        <path d="M${L(t.waist * 0.55)},80 Q${n(c - 2)},81.5 ${n(c)},80.5 Q${n(c + 2)},81.5 ${R(t.waist * 0.55)},80"/>
        <path d="M${L(t.waist * 0.55)},88 Q${n(c - 2)},89.5 ${n(c)},88.5 Q${n(c + 2)},89.5 ${R(t.waist * 0.55)},88"/>
        <path d="M${L(t.waist * 0.5)},96 Q${n(c - 2)},97 ${n(c)},96.5 Q${n(c + 2)},97 ${R(t.waist * 0.5)},96"/>
        <path d="M${L(t.waist * 0.9)},86 Q${L(t.waist * 0.7)},98 ${L(t.hip * 0.45)},108"/><path d="M${R(t.waist * 0.9)},86 Q${R(t.waist * 0.7)},98 ${R(t.hip * 0.45)},108"/>
        <path d="M${L(t.sh - 1)},49 Q${L(t.sh - 5)},55 ${L(t.chest - 2)},60"/><path d="M${R(t.sh - 1)},49 Q${R(t.sh - 5)},55 ${R(t.chest - 2)},60"/>
      </g>`;
      if (t.def > 0.5) def += `<g stroke="${SHADE}" fill="none" opacity="${o}" stroke-width="0.6">
        <path d="M${L(t.hip * 0.62)},124 Q${L(t.hip * 0.45)},140 ${L(t.hip * 0.42)},152"/><path d="M${R(t.hip * 0.62)},124 Q${R(t.hip * 0.45)},140 ${R(t.hip * 0.42)},152"/></g>`;
    } else if (t.def > 0 && f) {
      def += `<path d="M${n(c)},78 L${n(c)},100" stroke="${SHADE}" stroke-width="0.7" opacity="${n(t.def)}"/>
        <path d="M${L(t.waist * 0.8)},84 Q${L(t.waist * 0.6)},96 ${L(t.hip * 0.45)},106 M${R(t.waist * 0.8)},84 Q${R(t.waist * 0.6)},96 ${R(t.hip * 0.45)},106" stroke="${SHADE}" stroke-width="0.6" fill="none" opacity="${n(t.def)}"/>`;
    }
    const top = f ? `<path d="M${L(t.chest + 0.5)},60 Q${n(c - t.chest * 0.5)},${n(55 - t.soft)} ${n(c)},62 Q${n(c + t.chest * 0.5)},${n(55 - t.soft)} ${R(t.chest + 0.5)},60 L${R(t.chest + 0.3)},73 Q${n(c)},76 ${L(t.chest + 0.3)},73 Z" fill="#c2414b"/>
        <path d="M${L(t.sh - 5)},47 L${L(t.chest * 0.55)},61 M${R(t.sh - 5)},47 L${R(t.chest * 0.55)},61" stroke="#c2414b" stroke-width="1.8"/>` : '';
    const hair = f
      ? `<path d="M37,24 C36,8 64,8 63,24 C64,34 66,44 61,50 C58,40 60,30 58,24 C52,17 46,18 42,24 C40,30 42,40 39,50 C34,44 36,34 37,24 Z" fill="${HAIR}"/>`
      : `<path d="M38.5,20 C38,8 62,7 61.5,20 C59,14 54,13 50,13.5 C45,13 41,15 38.5,20 Z" fill="${HAIR}"/>`;
    return `<svg viewBox="-3 2 106 196" xmlns="http://www.w3.org/2000/svg" class="fig">
      ${f ? `<path d="M37,24 C37,36 38,46 40,50 L60,50 C62,46 63,36 63,24 Z" fill="${HAIR}"/>` : ''}
      ${leg(-1)}${leg(1)}
      <rect x="${n(c - 4.5)}" y="31" width="9" height="12" rx="3" fill="${SKIN}"/>
      <path d="${torso}" fill="${SKIN}"/>
      ${arm(-1)}${arm(1)}
      ${soft}${def}${top}${shorts}
      <ellipse cx="50" cy="22" rx="10.5" ry="12.5" fill="${SKIN}"/>
      <ellipse cx="39.4" cy="23" rx="1.6" ry="3" fill="${SKIN}"/><ellipse cx="60.6" cy="23" rx="1.6" ry="3" fill="${SKIN}"/>
      ${hair}
    </svg>`;
  }

  root.Bodies = { TYPES, CURRENT, TARGET, svg };
})(window);

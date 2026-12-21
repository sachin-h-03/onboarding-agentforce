/* =====================================================================
   Pure rules - no DOM, no Salesforce calls.
     Validation      ← prototype js/validation.js
     Driving factors ← prototype js/drivers.js (resolve / impact)
     Name check      ← prototype js/name-check.js (PSEUDO API with latency)
     Fees            ← Stage 1 fees from onbServiceConfig.PRICING (NER + extra activities; licence waived)
   In production the same rules must ALSO run server-side (Apex) on submit.
   ===================================================================== */
import { QUESTIONS, DOCUMENT_DEFAULTS, PRICING, onJourney } from 'c/onbServiceConfig';
import { MESSAGES } from 'c/onbContentConfig';
import { todayIso } from 'c/onbDummyData';

/* ================================================================== */
/* Validation                                                          */
/* ================================================================== */
export const RX = {
    email: /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/,
    url: /^(https?:\/\/)?([\w-]+\.)+[\w-]{2,}(\/\S*)?$/i,
    phone: /^[0-9 ]{7,15}$/,
    passport: /^[A-Z0-9]{6,12}$/i,
    arabic: /^[؀-ۿ\s0-9.,\-()]*$/
};
function msg(key, vars) {
    return Object.keys(vars || {}).reduce((s, k) => s.split('{' + k + '}').join(vars[k]), MESSAGES[key]);
}
function article(label) {
    label = (label || 'an option').toLowerCase();
    return (/^[aeiou]/.test(label) ? 'an ' : 'a ') + label;
}
export function isEmpty(v) {
    return Array.isArray(v) ? v.length === 0 : v == null || v === false || String(v).trim() === '';
}

/** Returns an error message or ''. `data` gives access to other answers (conditional rules). */
export function rule(def, value, data) {
    const v = value == null ? '' : value;
    const empty = isEmpty(v);
    if (def.required && empty) {
        if (def.type === 'checkbox') return def.requiredMsg || msg('requiredCheckbox');
        if (def.type === 'select' || def.type === 'radio') return msg('requiredChoice', { article: article(def.label) });
        if (def.type === 'multiselect' || def.type === 'checkboxes') return msg('requiredMulti', { item: def.label ? def.label.toLowerCase().replace(/s$/, '') : 'option' });
        return msg('required', { label: def.label || 'This field' });
    }
    if (empty || def.type === 'checkbox') return '';
    const s = String(v).trim();
    switch (def.type) {
        case 'email': if (!RX.email.test(s)) return msg('email'); break;
        case 'url': if (!RX.url.test(s)) return msg('url'); break;
        case 'tel': case 'phone': if (!RX.phone.test(s)) return msg('tel'); break;
        case 'number': {
            if (isNaN(Number(s))) return msg('number');
            if (def.min != null && Number(s) < def.min) return msg('min', { min: def.min });
            if (def.max != null && Number(s) > def.max) return msg('max', { max: def.max });
            const cap = def.maxBy && data ? (def.maxBy.map || {})[data[def.maxBy.field]] : null;
            if (cap != null && Number(s) > cap) return msg('maxBy', { max: cap });
            break;
        }
        case 'date':
            if (def.maxToday && s > todayIso()) return msg('dateFuture');
            if (def.minToday && s <= todayIso()) return msg('datePast');
            break;
        default:
    }
    if (def.rule === 'passport' && !RX.passport.test(s)) return msg('passport');
    if (def.rule === 'arabic' && !RX.arabic.test(s)) return msg('arabic');
    if (def.minlength && s.length < def.minlength) return msg('minlength', { n: def.minlength });
    if (def.maxlength && s.length > def.maxlength) return msg('maxlength', { n: def.maxlength });
    return '';
}

/* ---------------- Files ---------------- */
const MIME = { pdf: ['application/pdf'], png: ['image/png'], jpg: ['image/jpeg'], jpeg: ['image/jpeg'] };
export function docRules(u) {
    const accept = (u && u.accept) || DOCUMENT_DEFAULTS.accept;
    const maxSizeMb = (u && u.maxSizeMb) || DOCUMENT_DEFAULTS.maxSizeMb;
    return {
        accept, maxSizeMb,
        acceptAttr: accept.map((e) => '.' + e).concat(accept.includes('jpg') ? ['.jpeg'] : []).concat(accept.flatMap((e) => MIME[e] || [])).join(','),
        typesLabel: accept.map((e) => e.toUpperCase()).join(', ').replace(/, ([^,]*)$/, ' or $1'),
        listLabel: accept.map((e) => e.toUpperCase()).join(', ')
    };
}
export function fileSize(b) { return b < 1024 ? b + ' B' : b < 1048576 ? (b / 1024).toFixed(0) + ' KB' : (b / 1048576).toFixed(1) + ' MB'; }
export function checkFile(file, u) {
    const r = docRules(u);
    const ext = (String(file.name).split('.').pop() || '').toLowerCase();
    const okType = r.accept.some((e) => e === ext || (e === 'jpg' && ext === 'jpeg') || (MIME[e] || []).includes(file.type));
    if (!okType) return msg('fileType', { name: file.name, types: r.typesLabel });
    if (file.size > r.maxSizeMb * 1048576) return msg('fileSize', { name: file.name, size: fileSize(file.size), max: r.maxSizeMb });
    return '';
}

/* ================================================================== */
/* Driving factors                                                     */
/* ================================================================== */
const byKey = {};
function indexQuestions() {
    Object.keys(byKey).forEach((k) => { delete byKey[k]; });
    QUESTIONS.forEach((q) => { byKey[q.key] = q; });
}
indexQuestions();
onJourney(indexQuestions);
export { byKey as QUESTION_BY_KEY };

export function match(when, d) {
    if (!when) return true;
    return Object.keys(when).every((k) => when[k].indexOf(d[k]) > -1);
}
export function optLabel(k, v) {
    const q = byKey[k];
    const o = q && q.options.filter((x) => x.v === v)[0];
    return o ? o.label : v;
}
/* "because you chose Branch of a foreign company" - from a when-clause and the current answers */
export function reason(when, d) {
    if (!when) return '';
    return Object.keys(when).filter((k) => byKey[k]).map((k) => (d && d[k] && when[k].indexOf(d[k]) > -1 ? optLabel(k, d[k]) : when[k].map((v) => optLabel(k, v)).join(' or '))).join(' · ');
}
export function fixedOf(q, d) {
    return q.fixed && match(q.fixed.when, d) ? q.fixed : null;
}
/* Answers with fixed values applied (q.fixed); hidden questions cleared */
export function normalise(d) {
    const out = {};
    QUESTIONS.forEach((q) => { out[q.key] = d[q.key]; });
    QUESTIONS.forEach((q) => {
        const f = fixedOf(q, out);
        if (f) out[q.key] = f.v;
        if (q.when && !match(q.when, out)) out[q.key] = undefined;
    });
    return out;
}
export function visibleQuestions(d) { return QUESTIONS.filter((q) => match(q.when, d)); }
export function driversComplete(d) { return visibleQuestions(d).every((q) => !!d[q.key] || !!fixedOf(q, d)); }

/* The journey for these answers. Merges driver answers over the rest of the data so
   field-level conditions can also use ordinary answers (e.g. facility hazard → civil defence).
   Stage 2 steps (st.stage === 2, e.g. documents) are left out of the applicant's Stage 1
   application unless opts.stage2 is set (Authority requests in correction mode, read-only views). */
export function isStage2(st) { return !!st && st.stage === 2; }
export function resolve(def, data, opts) {
    const d = Object.assign({}, data, normalise(data));
    const withStage2 = !!(opts && opts.stage2);
    const steps = def.steps.filter((st) => (withStage2 || !isStage2(st)) && match(st.when, d)).map((st) => {
        const c = Object.assign({}, st);
        if (st.sections) c.sections = st.sections.filter((s) => match(s.when, d)).map((s) => Object.assign({}, s, { fields: (s.fields || []).filter((f) => match(f.when, d)) }));
        if (st.uploads) c.uploads = st.uploads.filter((u) => match(u.when, d));
        if (st.roleRulesBy) c.roleRules = st.roleRulesBy[d.entity] || st.roleRulesBy._default;
        if (st.titleBy && st.titleBy[d.entity]) c.title = st.titleBy[d.entity];
        return c;
    });
    const n = numberSteps(steps, def.sections, def.numbering, d);
    return Object.assign({}, def, { steps: n.steps, numTotal: n.total, drivers: d });
}

/* Section numbers from the definition's `sections` config. Consecutive steps listed in the same
   section (2 or more still visible) become one section with sub-sections: "05.1", "05.2".
   Everything else is a plain section. */
export function numberSteps(steps, sections, numbering, d) {
    const fmt = Object.assign({ pad: 2, separator: '.' }, numbering), pn = (n) => String(n).padStart(fmt.pad, '0');
    const secOf = {};
    (sections || []).forEach((sec) => (sec.steps || []).forEach((k) => { secOf[k] = sec; }));
    let num = 0;
    const out = steps.map((st) => Object.assign({}, st));
    for (let i = 0; i < out.length; i++) {
        const sec = secOf[out[i].key];
        let size = 1;
        while (sec && out[i + size] && secOf[out[i + size].key] === sec) size++;
        num++;
        const title = sec ? (sec.titleBy && d && sec.titleBy[d.entity]) || sec.title : '';
        for (let k = 0; k < size; k++) {
            const st = out[i + k], sub = size > 1 ? k + 1 : 0;
            Object.assign(st, { num, sub, numLabel: pn(num) + (sub ? fmt.separator + sub : ''), marker: sub ? num + fmt.separator + sub : pn(num),
                grp: sub ? { key: sec.key, title, desc: sec.desc || '', size, first: k === 0, last: k === size - 1 } : null });
        }
        i += size - 1;
    }
    return { steps: out, total: num };
}

/* What changing the answers does to an application that already has data.
   hasData(step, data) → short description of what was entered there ('' if nothing). */
export function impact(def, before, after, hasData) {
    const A = resolve(def, before), B = resolve(def, after);
    const keysA = A.steps.map((s) => s.key), keysB = B.steps.map((s) => s.key);
    const out = { setAside: [], added: [], restored: [], review: [], docsAside: [], docsAdded: [], changes: [] };
    QUESTIONS.forEach((q) => {
        if (A.drivers[q.key] !== B.drivers[q.key]) out.changes.push({ q: q.title, from: A.drivers[q.key] ? optLabel(q.key, A.drivers[q.key]) : '—', to: B.drivers[q.key] ? optLabel(q.key, B.drivers[q.key]) : '—' });
    });
    A.steps.forEach((st) => { if (keysB.indexOf(st.key) < 0) { const h = hasData(st, before); if (h) out.setAside.push({ step: st, what: h }); } });
    B.steps.forEach((st) => {
        if (keysA.indexOf(st.key) > -1) return;
        const h = hasData(st, after);
        (h ? out.restored : out.added).push({ step: st, what: h, why: reason(st.when, B.drivers) });
    });
    B.steps.forEach((st) => {
        const old = A.steps.filter((s) => s.key === st.key)[0];
        if (!old) return;
        if (st.roleRules && old.roleRules && JSON.stringify(st.roleRules) !== JSON.stringify(old.roleRules) && hasData(st, before))
            out.review.push({ step: st, why: 'Required roles change to: ' + st.roleRules.map((r) => r[2]).join(', ') + '.' });
        // who may hold shares changed: owners already entered may not fit, or one kind is now missing
        if (st.type === 'share-capital' && A.drivers.holders !== B.drivers.holders && B.drivers.holders && ((before.ownership || {}).rows || []).some((r) => r.kind !== 'company'))
            out.review.push({ step: st, why: 'Shareholders must now match “' + optLabel('holders', B.drivers.holders) + '”. Nothing is deleted - remove or add shareholders on this step.' });
        if (st.uploads && old.uploads) {
            const uk = st.uploads.map((u) => u.key), ok = old.uploads.map((u) => u.key);
            old.uploads.forEach((u) => { if (uk.indexOf(u.key) < 0 && ((before.uploads || {})[u.key] || []).length) out.docsAside.push(u); });
            st.uploads.forEach((u) => { if (ok.indexOf(u.key) < 0 && u.required) out.docsAdded.push(Object.assign({ why: reason(u.when, B.drivers) }, u)); });
        }
    });
    out.significant = out.setAside.length + out.restored.length + out.review.length + out.docsAside.length > 0;
    out.stepDelta = { plus: keysB.filter((k) => keysA.indexOf(k) < 0).length, minus: keysA.filter((k) => keysB.indexOf(k) < 0).length };
    return out;
}

/* ================================================================== */
/* Name check - PSEUDO API (simulated latency, no network)             */
/* ================================================================== */
const SUFFIX = [[/\bfz[\s-]*llc$/, 'م.ح ذ.م.م'], [/\bfze$/, 'م.م.ح'], [/\bfzco$/, 'ش.م.ح'], [/\bllc$/, 'ذ.م.م'], [/\(branch\)$/, '(فرع)'], [/\bbranch$/, 'فرع']];
const WORDS = {
    technologies: 'تكنولوجيز', technology: 'تكنولوجي', tech: 'تك', solutions: 'سوليوشنز', solution: 'سوليوشن',
    media: 'ميديا', group: 'جروب', global: 'جلوبال', digital: 'ديجيتال', studio: 'ستوديو', studios: 'ستوديوز',
    international: 'إنترناشيونال', services: 'سيرفيسز', consulting: 'كونسلتنج', consultancy: 'كونسلتنسي',
    trading: 'تريدنج', holding: 'هولدنج', holdings: 'هولدنجز', ventures: 'فنتشرز', labs: 'لابز', network: 'نتورك',
    systems: 'سيستمز', partners: 'بارتنرز', capital: 'كابيتال', academy: 'أكاديمي', events: 'إيفنتس',
    marketing: 'ماركتنج', gaming: 'جيمنج', games: 'جيمز', films: 'فيلمز', film: 'فيلم', productions: 'برودكشنز',
    production: 'برودكشن', creative: 'كرييتف', design: 'ديزاين', software: 'سوفتوير', data: 'داتا', cloud: 'كلاود',
    smart: 'سمارت', silverline: 'سلفرلاين', the: 'ذا', and: 'آند', of: 'أوف', al: 'ال'
};
const DIGRAPH = { sh: 'ش', ch: 'تش', th: 'ث', kh: 'خ', gh: 'غ', ph: 'ف', oo: 'و', ee: 'ي', ou: 'و', ck: 'ك', qu: 'كو' };
const LETTER = { a: 'ا', b: 'ب', c: 'ك', d: 'د', e: 'ي', f: 'ف', g: 'ج', h: 'ه', i: 'ي', j: 'ج', k: 'ك', l: 'ل', m: 'م',
    n: 'ن', o: 'و', p: 'ب', q: 'ق', r: 'ر', s: 'س', t: 'ت', u: 'و', v: 'ف', w: 'و', x: 'كس', y: 'ي', z: 'ز' };
const INITIAL = { a: 'ا', e: 'إ', i: 'إ', o: 'أو', u: 'أ' };

function wordAr(w) {
    if (WORDS[w]) return WORDS[w];
    if (/^\d+$/.test(w)) return w;
    let out = '', i = 0;
    while (i < w.length) {
        const two = w.substr(i, 2), ch = w[i];
        if (w.substr(i, 3) === 'igh') { out += i === 0 ? 'آي' : 'اي'; i += 3; continue; }
        if (i > 0 && ch === w[i - 1] && !DIGRAPH[two]) { i++; continue; }
        if (DIGRAPH[two]) { out += DIGRAPH[two]; i += 2; continue; }
        if (i === 0 && INITIAL[ch]) { out += INITIAL[ch]; i++; continue; }
        if (ch === 'c' && /[eiy]/.test(w[i + 1] || '')) { out += 'س'; i++; continue; }
        if (ch === 'e' && i === w.length - 1) { i++; continue; }
        if (ch === 'a' && i === w.length - 1) { out += 'ا'; i++; continue; }
        if ((ch === 'e' || ch === 'a') && i > 0 && !/[aeiou]/.test(w[i - 1]) && /[^aeiouy]/.test(w[i + 1] || 'x') && w.length > 4) { i++; continue; }
        out += LETTER[ch] || ''; i++;
    }
    return out;
}
export function transliterateSync(en) {
    let s = String(en || '').trim().toLowerCase().replace(/\./g, '').replace(/\s+/g, ' ');
    if (!s) return '';
    let tail = '';
    SUFFIX.some((p) => { if (p[0].test(s)) { tail = p[1]; s = s.replace(p[0], '').trim(); return true; } return false; });
    const body = s.replace(/&/g, ' and ').split(/[\s-]+/).filter(Boolean).map((w) => wordAr(w.replace(/[^a-z0-9]/g, ''))).filter(Boolean).join(' ');
    return (body + (tail ? ' ' + tail : '')).trim();
}

// Stand-in for the Registry name index (base names, legal form stripped)
const REGISTERED = ['nexus technologies', 'global trading', 'gulf solutions', 'al noor', 'creative media',
    'falcon ventures', 'blue ocean', 'smart systems', 'desert rose', 'nova studios', 'pearl capital', 'horizon group'];
const RESTRICTED = [
    [/\b(emirates?|uae|abu dhabi|dubai|sharjah|federal|government|ministry|national)\b/, 'contains a government or place name that needs prior approval'],
    [/\b(un|united nations|unesco|who|interpol|red crescent|red cross)\b/, 'contains the name of an international organisation'],
    [/\b(islamic|allah|mosque|church|holy|sheikh|royal)\b/, 'contains a religious or honorific term that needs prior approval'],
    [/\b(bank|insurance|exchange)\b/, 'contains a regulated-activity word (bank, insurance, exchange)'],
    [/\bltd\b|\blimited\b/, 'adds “Ltd” to the legal form - use the legal form only once']
];
const ALT = ['Group', 'Partners', 'Ventures', 'Labs', 'Studio', 'Collective', 'Works'];

export function baseName(en) {
    return String(en || '').toLowerCase().replace(/\./g, '').replace(/\(branch\)|\b(fz[\s-]*llc|fze|fzco|llc)\b/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
}
function hash(s) { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h); }
function suffixOf(en) { const m = String(en).match(/\s*(fz[\s-]*llc|fze|fzco|llc)\.?\s*$/i); return m ? ' ' + m[1].toUpperCase().replace(/\s+/, ' ') : ''; }
export function checkNameSync(en, ar) {
    const b = baseName(en);
    if (b.length < 3) return { available: false, code: 'INVALID', reason: 'The name is too short - use at least 3 letters before the legal form.' };
    for (let i = 0; i < RESTRICTED.length; i++) if (RESTRICTED[i][0].test(' ' + String(en).toLowerCase() + ' ')) return { available: false, code: 'RESTRICTED', reason: 'This name ' + RESTRICTED[i][1] + '.' };
    if (REGISTERED.indexOf(b) > -1) return { available: false, code: 'TAKEN', reason: 'A company with this name is already registered.' };
    if (REGISTERED.some((r) => b.indexOf(r) === 0 && b.length - r.length <= 2)) return { available: false, code: 'SIMILAR', reason: 'This name is too similar to an existing registered company.' };
    if (!ar || !String(ar).trim()) return { available: false, code: 'NO_ARABIC', reason: 'Add the Arabic name before checking.' };
    return { available: true, code: 'OK', reason: 'Available to reserve.' };
}
function suggest(en) {
    const b = baseName(en).replace(/\b\w/g, (c) => c.toUpperCase()), sfx = suffixOf(en), h = hash(b), out = [];
    for (let k = 0; out.length < 3 && k < ALT.length; k++) {
        if (new RegExp('\\b' + ALT[(h + k) % ALT.length] + '\\b', 'i').test(b)) continue;
        const cand = b + ' ' + ALT[(h + k) % ALT.length] + sfx;
        if (checkNameSync(cand, transliterateSync(cand)).available) out.push(cand);
    }
    return out;
}
function delay(ms) {
    // eslint-disable-next-line @lwc/lwc/no-async-operation
    return new Promise((r) => setTimeout(r, ms));
}
export const NameCheck = {
    transliterate: (en) => delay(350 + Math.random() * 250).then(() => ({ ar: transliterateSync(en) })),
    checkAvailability: (en, ar) => delay(800 + Math.random() * 600).then(() => {
        const r = checkNameSync(en, ar);
        if (!r.available && r.code !== 'NO_ARABIC' && r.code !== 'INVALID') r.suggestions = suggest(en);
        r.en = en; r.ar = ar; r.checkedAt = new Date().toISOString();
        return r;
    }),
    baseName
};

/* ================================================================== */
/* Fees - Stage 1, calculated locally from PRICING and the answers     */
/*   NER fee            AED 10, always                                  */
/*   Activities         first 5 included, AED 1,000 for each extra one  */
/*   Licence fee        shown for transparency, waived for year 1 (0)   */
/* Nothing else is charged at submission.                               */
/* ================================================================== */
export function calculateFees(data) {
    const d = Object.assign({}, data, normalise(data || {}));
    const lines = [];
    if (d.entity && PRICING.licence[d.entity] != null) {
        lines.push({ key: 'lic', label: PRICING.licenceLabel[d.entity], amount: 0, originalAmount: PRICING.licence[d.entity], waived: true,
            note: 'Waived for the first year - nothing to pay' });
    }
    lines.push({ key: 'ner', label: PRICING.nerLabel, amount: PRICING.nerFee, note: 'One-off, on submission' });
    const acts = (d.activities || []).length, extra = Math.max(0, acts - PRICING.includedActivities);
    lines.push(extra
        ? { key: 'act', label: 'Additional business activities × ' + extra, amount: extra * PRICING.extraActivity, note: PRICING.includedActivities + ' activities included · ' + acts + ' selected' }
        : { key: 'act', label: 'Business activities (' + acts + ' of ' + PRICING.includedActivities + ' included)', amount: 0, note: 'Up to ' + PRICING.includedActivities + ' activities at no charge' });
    const net = lines.reduce((s, l) => s + l.amount, 0);
    const vat = Math.round(net * PRICING.vatRate * 100) / 100;
    const waived = lines.filter((l) => l.waived).reduce((s, l) => s + l.originalAmount, 0);
    return { lines, net, vat, vatRate: PRICING.vatRate, waived, total: Math.round((net + vat) * 100) / 100 };
}
/** Invoice totals for an additional payment (prototype CMA.ONB.total) */
export function invoiceTotal(p) {
    const net = p.lines.reduce((s, l) => s + l.amount, 0), vat = Math.round(net * (p.vatRate || 0) * 100) / 100;
    return { net, vat, total: net + vat };
}
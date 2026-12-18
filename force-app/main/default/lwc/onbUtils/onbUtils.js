/* =====================================================================
   Shared helpers (prototype: CMA.util in js/app.js).
   Pure functions plus three small cross-component services:
     fire()/toast()      - one composed event the root component listens to
     focus registry      - replaces the prototype's document.querySelector('#id')
                           jumps from error summaries to fields in child components
   ===================================================================== */
import { todayIso } from 'c/onbDummyData';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sept', 'Oct', 'Nov', 'Dec'];

/* "2026-11-25" → "25 Nov 2026" (existing portal date format retained) */
export function fmtDate(iso) {
    if (!iso) return '—';
    const p = String(iso).slice(0, 10).split('-');
    if (p.length < 3) return iso;
    return parseInt(p[2], 10) + ' ' + MONTHS[parseInt(p[1], 10) - 1] + ' ' + p[0];
}
export function fmtMoney(n) {
    return 'AED ' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 0 });
}
/* Amounts with fils only when needed: AED 4,882.50 / AED 4,650 */
export function money(n) {
    return 'AED ' + Number(n).toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
}
export function fmtN(n) { return Number(n).toLocaleString('en-US'); }
export function fileSize(b) {
    return b < 1024 ? b + ' B' : b < 1048576 ? (b / 1024).toFixed(0) + ' KB' : (b / 1048576).toFixed(1) + ' MB';
}
export function today() { return todayIso(); }
export function uid(p) { return (p || 'id') + '-' + Math.random().toString(36).slice(2, 9); }
export function clone(x) { return x == null ? x : JSON.parse(JSON.stringify(x)); }
export function pad2(n) { return String(n).padStart(2, '0'); }
export function initials(n) {
    return String(n || '').split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase();
}
export function plural(n, word, many) { return n + ' ' + (n === 1 ? word : many || word + 's'); }
export function debounce(fn, ms) {
    let t;
    return function debounced(...a) {
        clearTimeout(t);
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        t = setTimeout(() => fn.apply(this, a), ms);
    };
}
export function wait(ms) {
    // eslint-disable-next-line @lwc/lwc/no-async-operation
    return new Promise((r) => setTimeout(r, ms));
}

/* Generates a real file download from text - simulates document / receipt downloads. */
export function download(filename, text) {
    try {
        const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = filename;
        a.click();
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        return true;
    } catch (e) {
        return false;
    }
}
export function copyText(text) {
    try {
        if (navigator.clipboard) navigator.clipboard.writeText(text);
    } catch (e) {
        /* clipboard not available - the toast still confirms the value */
    }
}

/* ---------------- events to the root component ---------------- */
/** Every child reports user intent through one composed event: { act, ...detail } */
export function fire(cmp, act, detail) {
    cmp.dispatchEvent(new CustomEvent('onbaction', { detail: Object.assign({ act }, detail || {}), bubbles: true, composed: true }));
}
/** Toast request (prototype: CMA.toast(title, msg, kind)) */
export function toast(cmp, title, message, kind) {
    cmp.dispatchEvent(new CustomEvent('onbtoast', { detail: { title, message: message || '', kind: kind || 'success' }, bubbles: true, composed: true }));
}

/* ---------------- focus targets ----------------
   Elements carrying data-focus-key="f-name1En" (fields, upload slots, questions …) are
   registered by the component that renders them; the root can then scroll to / focus
   any of them by key, across component boundaries. */
const targets = new Map();
export function registerFocusTargets(template) {
    if (!template) return;
    template.querySelectorAll('[data-focus-key]').forEach((el) => targets.set(el.getAttribute('data-focus-key'), el));
}
export function focusKey(key, opts) {
    const el = targets.get(key);
    if (!el || !el.isConnected) return false;
    el.scrollIntoView({ behavior: 'smooth', block: (opts && opts.block) || 'center' });
    const f = el.matches('input,select,textarea,button') ? el : el.querySelector('input:not([type=hidden]),select,textarea,button') || el;
    try { f.focus({ preventScroll: true }); } catch (e) { /* not focusable */ }
    return true;
}
/* Page scroll lock shared by dialogs and full-screen panels: the page scrolls again only when
   the last holder lets go (a dialog closing inside full screen must not unlock it). */
const scrollHolders = new Set();
export function lockScroll(holder) {
    scrollHolders.add(holder);
    try { document.body.style.overflow = 'hidden'; } catch (e) { /* not allowed - fine */ }
}
export function unlockScroll(holder) {
    scrollHolders.delete(holder);
    if (!scrollHolders.size) { try { document.body.style.overflow = ''; } catch (e) { /* ignore */ } }
}

/* LWC does not bind `value` on <textarea> (compiler warning LWC1057), so text set from code - a reason chip,
   a restored draft, a default message - never appears. Templates put the value in data-value instead and
   components call this from renderedCallback. The box the user is typing in is left alone. */
export function syncTextareas(template) {
    const active = template.activeElement;
    template.querySelectorAll('textarea[data-value]').forEach((el) => {
        const v = el.dataset.value || '';
        if (el !== active && el.value !== v) el.value = v;
    });
}

/** The licence number of an issued application: the one the Authority recorded, else derived from the request number */
export function licenceNo(app) {
    if (app && app.licenceNo) return app.licenceNo;
    const n = String((app && app.srNo) || '').replace(/\D/g, '').replace(/^0+/, '');
    return n ? 'BL-' + n : 'BL-2219';
}

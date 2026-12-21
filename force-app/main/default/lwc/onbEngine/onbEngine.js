/* =====================================================================
   Application engine - the logic half of the prototype's
   js/service-request.js, without any rendering.

   One Journey instance holds the application state (prototype "S"):
   definition (resolved from the driving factors), values, current step,
   validation visibility, correction mode, name checks, save / submit.
   The root component (c-customer-onboarding-portal) owns the instance,
   passes view-models to child components and calls these methods when
   children report user actions.

   Modes (unchanged from the prototype):
     draft       - every step editable; step 1 unlocks the rest
     read-only   - submitted application (under review, payment, licence)
     correction  - only the sections / records / fields / documents the Authority
                   flagged ('Returned for correction', in either stage)
     stage 2     - 'Documents required': Stage 1 is approved; only the Stage 2 steps
                   (document generation, supporting documents) + "Review & submit"

   Stages:
     Stage 1  - details, names, officers, shareholders, UBO, review, payment & submit.
                The Authority approves the name and verifies the people (no separate
                name request).
     Stage 2  - steps marked stage: 2 (documents). Open once Stage 1 is approved;
                submitted on their own for the final review.
   ===================================================================== */
import { DEFINITION, OFFICER_FIELDS, UBO_FIELDS, ACTIVITIES, FACILITY_LABEL, NAME_APPROVAL, NOTARIZATION_SERVICE, STAGE_INFO, onJourney } from 'c/onbServiceConfig';
import { STEP_STATUS_LABEL, RETURNED_STATUSES, STAGE2_OPEN } from 'c/onbContentConfig';
import { APP_ID, todayIso, SR_PREFIX } from 'c/onbDummyData';
import { rule, resolve, isStage2, numberSteps, impact as driverImpact, normalise, visibleQuestions, fixedOf, QUESTION_BY_KEY, NameCheck, calculateFees, isEmpty, optLabel } from 'c/onbRules';
import { analyse, CID, THRESH, fp, fmtN, SCHEMA, optionsOf, fullName } from 'c/onbOwnershipModel';


const clone = (x) => (x == null ? x : JSON.parse(JSON.stringify(x)));
const trimv = (v) => String(v == null ? '' : v).trim();
/* ================================================================== */
/* Correction log (app.corrections) - one entry per round the Authority sent back:            */
/*   { no, type: 'correction' | 'documents', label, status: 'open' | 'resubmitted',            */
/*     returnedOn, dueBy, officer, summary, resubmittedOn,                                     */
/*     items: [{ id, step, stepTitle, title, comment, scope, fields, docs,                     */
/*               outcome: 'changed' | 'note' | 'unchanged', changes: [{ kind, field | doc,     */
/*               who, label, from, to }], note }] }                                            */
/* It keeps what was asked, by whom, and exactly what the applicant changed - the history and  */
/* the Authority's "Changed" badges are read from it.                                          */
/* ================================================================== */
function roundLabel(log, type) {
    const n = log.filter((r) => r.type === type).length + 1;
    return type === 'documents' ? 'Document correction ' + n : 'Correction ' + n;
}
/** A new round opened by the Authority (any round still open is replaced by it) */
export function openRound(app, corr, type) {
    const log = ((app && app.corrections) || []).filter((r) => r.status !== 'open');
    const t = type || 'correction';
    log.push({ no: log.length + 1, type: t, stage: corr.stage || 1, label: roundLabel(log, t), status: 'open', returnedOn: corr.returnedOn, dueBy: corr.dueBy, officer: corr.officer, summary: corr.summary || '',
        items: corr.items.map((it) => ({ id: it.id, step: it.step, title: it.title, comment: it.comment || '', scope: it.scope || '', fields: it.fields || [], docs: it.docs || [], record: it.record || null })) });
    return log;
}
/** The applicant resubmitted: the open round is closed with what was done about each item */
export function closeRound(app, corr, type, records) {
    let log = (app && app.corrections) || [];
    if (!log.some((r) => r.status === 'open')) log = openRound(app, corr, type); // demo data without a log entry
    log = log.map((r) => (r.status !== 'open' ? r : Object.assign({}, r, { status: 'resubmitted', resubmittedOn: todayIso(), items: records })));
    return log;
}
/** The latest resubmitted round - what the reviewer should check first */
export function lastResubmitted(app) {
    const log = ((app && app.corrections) || []).filter((r) => r.status === 'resubmitted');
    return log.length ? log[log.length - 1] : null;
}

const same = (a, b) => JSON.stringify(a == null ? '' : a) === JSON.stringify(b == null ? '' : b);
const slug = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
function hashOf(str) { let h = 0; for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) | 0; return (h >>> 0).toString(36); }
/** Next working day (Mon-Fri) on or after iso */
function workday(iso) { let d = iso; for (let k = 0; k < 3; k++) { const w = new Date(d + 'T00:00:00Z').getUTCDay(); if (w !== 0 && w !== 6) break; d = addDays(d, 1); } return d; }
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const weekday = (iso) => WEEKDAYS[new Date(iso + 'T00:00:00Z').getUTCDay()];
function addDays(iso, n) { const t = new Date(iso + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); }
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sept', 'Oct', 'Nov', 'Dec'];
const fmtD = (iso) => { if (!iso) return '—'; const p = String(iso).slice(0, 10).split('-'); return parseInt(p[2], 10) + ' ' + MONTHS[parseInt(p[1], 10) - 1] + ' ' + p[0]; };
export function filled(v) { return Array.isArray(v) ? v.length > 0 : v != null && v !== '' && v !== false; }
export function fmtVal(v) { return Array.isArray(v) ? v.join(', ') : v === true ? 'Yes' : v === false ? 'No' : v == null || v === '' ? '—' : String(v); }

/* ------------------------------------------------------------------ */
/* Field helpers shared with the rendering components                  */
/* ------------------------------------------------------------------ */
export function visible(f, values) {
    if (!f.showIf) return true;
    const v = values[f.showIf.field];
    return Array.isArray(f.showIf.equals) ? f.showIf.equals.indexOf(v) > -1 : v === f.showIf.equals || (f.showIf.equals === true && !!v);
}
/** Options for select / radio / checkboxes, including dependent dropdowns (optionsBy) */
export function optionsFor(f, values) {
    let src = f.options;
    if (f.optionsBy) src = (f.optionsBy.map || {})[values[f.optionsBy.field]] || [];
    return (src || []).map((o) => (typeof o === 'string' ? { v: o } : o));
}
export function validateFields(fields, values) {
    const errs = {};
    fields.forEach((f) => {
        if (!visible(f, values) || f.type === 'static' || f.readOnly) return;
        if (f.type === 'activities') {
            const sel = values[f.name] || [];
            if (f.required && !sel.length) errs[f.name] = 'Add at least one business activity.';
            else if (sel.length && sel.indexOf(values.mainActivity) < 0) errs[f.name] = 'Choose one of your selected activities as the main activity.';
            return;
        }
        const m = rule(f, values[f.name], values);
        if (m) errs[f.name] = m;
    });
    return errs;
}
export function allFields(st) {
    const out = [];
    ((st && st.sections) || []).forEach((sec) => (sec.fields || []).forEach((f) => out.push(f)));
    return out;
}
export function activityByName(n) { return ACTIVITIES.filter((a) => a.name === n)[0] || { name: n, category: '—', desc: '' }; }

/* ------------------------------------------------------------------ */
/* Records - sections that hold several entries (officers, shareholders,*/
/* UBO by other means). The Authority can return one record, or single  */
/* fields / documents of one record; only those open for the applicant. */
/* ------------------------------------------------------------------ */
const OWN_TYPE = { yesno: 'radio', select: 'select', date: 'date', email: 'email' };
const OWNER_FIELDS = {};
onJourney(() => Object.keys(OWNER_FIELDS).forEach((k) => { delete OWNER_FIELDS[k]; })); // built from the countries list
function ownerFields(kind) {
    if (OWNER_FIELDS[kind]) return OWNER_FIELDS[kind];
    const out = [];
    (SCHEMA[kind] || []).forEach((sec) => sec.fields.forEach((f) => out.push({
        name: f.k, label: f.l, type: OWN_TYPE[f.t] || 'text', required: !!f.req, span: f.full ? 2 : 1, group: sec.title,
        options: f.t === 'yesno' ? [{ v: 'Yes' }, { v: 'No' }] : f.t === 'select' ? optionsOf(f).map((x) => ({ v: x })) : undefined,
        showIf: f.showIf ? { field: f.showIf.k, equals: f.showIf.eq } : undefined, rule: f.k === 'passport' ? 'passport' : undefined
    })));
    OWNER_FIELDS[kind] = out;
    return out;
}
/** Upload key of a record's document (kept in data.uploads like any other document) */
export function recDocKey(recId, doc) { return 'rec-' + recId + '-' + doc; }
/** The records of a multi-record step: [{ id, name, kind, kindLabel, icon, fields, values, docs: [{ key, doc, label }] }] */
export function stepRecords(st, d) {
    if (!st || !d) return [];
    if (st.type === 'officers') return (d.officers || []).map((o) => ({ id: o.id, name: o.name, kind: 'officer', icon: 'user', kindLabel: 'Officer · ' + (o.roles || []).join(', '), fields: OFFICER_FIELDS, values: o, docs: [] }));
    if (st.type === 'share-capital') {
        return (((d.ownership || {}).rows) || []).filter((r) => r.parentId && r.kind !== 'company').map((r) => ({
            id: r.id, name: fullName(r.kind, r.d || {}) || r.name || 'Shareholder', kind: r.kind, icon: r.kind === 'individual' ? 'user' : 'building',
            kindLabel: (r.kind === 'individual' ? 'Individual' : 'Corporate') + ' shareholder' + (r.parentId !== CID ? ' (indirect owner)' : ''),
            fields: ownerFields(r.kind), values: r.d || {}, docs: r.kind === 'individual' ? [{ key: recDocKey(r.id, 'passport'), doc: 'passport', label: 'Passport copy' }] : []
        }));
    }
    if (st.type === 'ubo') return (d.uboOther || []).map((u) => ({ id: u.id, name: u.name, kind: 'ubo', icon: 'shield', kindLabel: 'Beneficial owner · ' + (u.basis || 'other means'), fields: UBO_FIELDS, values: u, docs: [] }));
    return [];
}
export const RECORD_TYPES = ['officers', 'share-capital', 'ubo'];

const DEFAULT_ROLE_RULES = [['General Manager', 1, 'General Manager'], ['Director', 2, 'At least 2 Directors'], ['Secretary', 1, 'Secretary']];
export const NC_BADGE = {
    idle: ['neutral', 'Not checked'], unchecked: ['neutral', 'Not checked'], checking: ['info', 'Checking…'],
    stale: ['warning', 'Changed - check again'], available: ['success', 'Available'], taken: ['danger', 'Not available']
};

export class Journey {
    /**
     * @param store   c/onbStore
     * @param opts    { viewFull: boolean, readOnly: boolean, notify(): void, toast(title,msg,kind): void }
     *                readOnly: always read-only, whatever the status (the back office's view of a draft)
     */
    constructor(store, opts) {
        this.store = store;
        this.notify = (opts && opts.notify) || (() => {});
        this.toast = (opts && opts.toast) || (() => {});
        this.ncTimers = {};
        this.init(!!(opts && opts.viewFull), !!(opts && opts.readOnly));
    }

    /* ================================================================ */
    /* Init                                                              */
    /* ================================================================ */
    init(viewFull, forceReadOnly) {
        const req = this.store.getApp();
        const corr = RETURNED_STATUSES.indexOf(req.status) > -1 && req.correction && !viewFull ? req.correction : null;
        const s2 = req.status === STAGE2_OPEN && !viewFull; // Stage 2 open: documents
        const submittedDraft = this.store.getDraft(req.id);
        const draftKey = req.id + (corr ? '-corr' : s2 ? '-s2' : '');
        const draft = this.store.getDraft(draftKey);
        const readOnly = (!!forceReadOnly && !corr && !s2) || (req.status !== 'Draft' && !corr && !s2);
        const fresh = !draft && (corr || s2) && submittedDraft;
        this.S = {
            baseDef: DEFINITION, origDef: DEFINITION, def: DEFINITION,
            req, readOnly, corr, s2, draftKey, viewFull,
            base: submittedDraft ? clone(submittedDraft.data) : {},
            data: draft ? clone(draft.data) : fresh ? clone(submittedDraft.data) : {},
            current: draft ? draft.current || 0 : 0,
            unlocked: readOnly || !!corr || s2 || !!(draft && draft.unlocked),
            lastSaved: draft ? draft.savedAt : null,
            showErrors: {}, dirty: false, submitted: false, submitting: false, returnToReview: false, guideClosed: {}, ncBusy: {}, resubmitted: null, corrView: 'all'
        };
        this.ensureData();
        if (corr) {
            this.S.data.corrResponses = this.S.data.corrResponses || {};
            this.S.base.uploads = this.S.base.uploads || {};
            this.S.base.officers = this.S.base.officers || [];
            // returned documents start empty so a new file is clearly required (the returned file is shown in the comment)
            if (fresh) corr.items.forEach((it) => (it.docs || []).forEach((k) => { this.S.data.uploads[k] = []; }));
        }
        this.resolveJourney();
        if (!this.S.unlocked && this.isValid(0)) this.S.unlocked = true;
        if (readOnly) this.S.current = 0;
        if (!this.canGo(this.S.current)) this.S.current = 0;
        if (corr && this.step().ctx) this.S.current = Math.max(0, this.steps().findIndex((x) => !x.ctx)); // open on the first flagged step
    }
    /** Which stage the journey is showing: 2 in Stage 2 (open, corrections of Stage 2, or a read-only Stage 2 application) */
    stage() { const S = this.S; return S.s2 || (S.corr && S.corr.stage === 2) ? 2 : (S.req && S.req.stage) || 1; }
    stageInfo(n) { return STAGE_INFO[n || this.stage()]; }

    ensureData() {
        const d = this.S.data;
        d.officers = d.officers || []; d.uploads = d.uploads || {};
        d.ownership = d.ownership || null;
        d.uboOther = d.uboOther || [];
        if (d.activities && !Array.isArray(d.activities)) d.activities = [d.activities];
        d.nameCheck = d.nameCheck || {}; d.arManual = d.arManual || {};
        if (!this.S.readOnly && !this.S.s2) {
            // configured default values (only fill what the applicant has never answered)
            this.S.baseDef.steps.forEach((st) => allFields(st).forEach((f) => { if (f.default !== undefined && d[f.name] === undefined) d[f.name] = f.default; }));
            if (d.entity && !d.legalEntity) d.legalEntity = (QUESTION_BY_KEY.entity.options.filter((o) => o.v === d.entity)[0] || {}).legal;
            this.syncDerived();
        }
    }

    get data() { return this.S.data; }
    /** The application's service request number as the applicant knows it: SR-00032118 */
    srNo() { const r = this.S.req || {}; return r.srNo || SR_PREFIX + r.id; }
    /** Next number in the SR sequence for a sub-request (name approval, Document Notarization) */
    nextSrNo() {
        const app = this.store.getApp(), num = (x) => parseInt(String(x || '').replace(/^\D+/, ''), 10) || 0;
        if (app.sfId) { // a real request: the next SR number belongs to someone else's request, so number within this one
            const k = (parseInt(app.srSeq, 10) || 0) + 1;
            this.store.saveApp({ srSeq: k });
            return app.srNo + '-' + k;
        }
        const n = Math.max(num(app.id), num(app.srSeq), num(app.notarization && app.notarization.id)) + 1;
        this.store.saveApp({ srSeq: n });
        return SR_PREFIX + String(n).padStart(String(app.id).length, '0');
    }
    get req() { return this.S.req; }

    /* ================================================================ */
    /* Driving factors - the journey follows the answers                */
    /* ================================================================ */
    resolveJourney() {
        const S = this.S;
        // a read-only / Stage 1 correction view of an application without generated documents has no such step to show
        const base = this.hideDocGen() ? Object.assign({}, S.baseDef, { steps: S.baseDef.steps.filter((st) => st.type !== 'doc-generation') }) : S.baseDef;
        let r = this.withDocUploads(resolve(base, S.data, { stage2: this.includeStage2() }));
        if (this.stage() === 2 && !S.readOnly) r = this.stage2Only(r); // Stage 2 (open or corrections): only its steps, numbered from 01
        S.origDef = r;
        S.def = S.s2 ? this.stage2Def(r) : S.corr ? this.correctionDef(r, S.corr) : r;
        if (S.current > S.def.steps.length - 1) S.current = 0;
    }
    /* Stage 2 steps belong to the journey in Stage 2 (open or returned), and read-only once the application reached Stage 2. */
    includeStage2() {
        const S = this.S;
        if (S.s2) return true;
        if (S.corr) return S.corr.stage === 2;
        if (!S.readOnly) return false;
        const up = S.data.uploads || {};
        return (S.req && S.req.stage === 2 && S.req.status !== STAGE2_OPEN) || !!S.data.docGen || S.baseDef.steps.some((st) => isStage2(st) && (st.uploads || []).some((u) => (up[u.key] || []).length));
    }
    /** Only the Stage 2 steps, numbered 01, 02 … */
    stage2Only(def) {
        const n = numberSteps(def.steps.filter(isStage2), [], def.numbering, def.drivers);
        return Object.assign({}, def, { steps: n.steps, numTotal: n.total + (this.S.s2 ? 1 : 0) });
    }
    /** Stage 2 journey: the documents steps + "Review & submit" */
    stage2Def(def) {
        const n = def.steps.length + 1, lbl = String(n).padStart(2, '0');
        return Object.assign({}, def, { steps: def.steps.concat([{ key: 's2submit', num: n, sub: 0, numLabel: lbl, marker: lbl, grp: null, stage: 2,
            title: 'Review & Submit', desc: 'Check your documents and submit Stage 2', type: 'stage2-submit' }]), numTotal: n });
    }
    /* Short description of what has been entered on a step - used to explain what a change sets aside */
    describeData(st, d) {
        let n;
        switch (st.type) {
            case 'form':
                n = 0; (st.sections || []).forEach((sec) => (sec.fields || []).forEach((f) => { if (!f.readOnly && f.default === undefined && filled(d[f.name])) n++; }));
                return n ? n + ' detail' + (n > 1 ? 's' : '') + ' entered' : '';
            case 'officers': n = (d.officers || []).length; return n ? n + ' officer' + (n > 1 ? 's' : '') + ' (' + d.officers.map((o) => o.name).join(', ') + ')' : '';
            case 'share-capital': {
                const rows = ((d.ownership || {}).rows || []).filter((r) => r.kind !== 'company'), cls = ((d.ownership || {}).classes || []).length;
                return rows.length || cls ? (cls ? cls + ' share class' + (cls > 1 ? 'es' : '') : '') + (rows.length ? (cls ? ', ' : '') + rows.length + ' shareholder' + (rows.length > 1 ? 's' : '') : '') : '';
            }
            case 'ubo': return (d.uboOther || []).length || d.uboConfirmed ? 'Beneficial ownership declaration' : '';
            case 'documents': n = (st.uploads || []).filter((u) => ((d.uploads || {})[u.key] || []).length).length; return n ? n + ' document' + (n > 1 ? 's' : '') + ' uploaded' : '';
            case 'doc-generation': n = ((d.docGen && d.docGen.docs) || []).filter((g) => ((d.uploads || {})[g.key] || []).length).length; return d.docGen ? 'Generated documents' + (n ? ', ' + n + ' notarised cop' + (n > 1 ? 'ies' : 'y') + ' uploaded' : '') : '';
            default: return '';
        }
    }
    /** Returns null when applied straight away, or the impact to confirm first (impact dialog). */
    pickDriver(key, value) {
        if (this.S.readOnly || this.S.data[key] === value) return null;
        const patch = { [key]: value };
        const after = Object.assign({}, this.S.data, patch);
        const imp = driverImpact(this.S.baseDef, this.S.data, after, (st, d) => this.describeData(st, d));
        if (!this.S.unlocked || !imp.significant) { this.applyDrivers(patch, imp); return null; }
        return { patch, imp };
    }
    applyDrivers(patch, imp) {
        Object.assign(this.S.data, patch);
        this.followDrivers(imp);
        this.resolveJourney();
        this.changed();
        if (this.S.unlocked) this.saveDraft(true);
        const dl = imp.stepDelta;
        if (this.S.unlocked && (dl.plus || dl.minus || imp.docsAdded.length))
            this.toast('Application updated', [dl.plus ? dl.plus + ' step' + (dl.plus > 1 ? 's' : '') + ' added' : '', dl.minus ? dl.minus + ' removed' : '', imp.docsAdded.length ? imp.docsAdded.length + ' new document' + (imp.docsAdded.length > 1 ? 's' : '') : ''].filter(Boolean).join(' · '), 'info');
    }
    /** What follows from changed set-up answers, whoever changed them: derived values, steps to check again, declaration */
    followDrivers(imp) {
        const d = this.S.data, n = normalise(d);
        if (n.facility) d.facility = n.facility;
        const ent = QUESTION_BY_KEY.entity.options.filter((o) => o.v === d.entity)[0];
        if (ent) d.legalEntity = ent.legal;
        d.officeType = FACILITY_LABEL[d.facility] || d.officeType;
        d.reviewFlags = d.reviewFlags || {};
        imp.review.forEach((r) => { d.reviewFlags[r.step.key] = r.why; });
        imp.restored.forEach((r) => { d.reviewFlags[r.step.key] = 'This step is back with the answers you entered earlier - check they still apply.'; });
        if (imp.significant) d.declaration = false; // the application changed under the declaration - confirm it again
    }
    /**
     * Answers saved outside the form (by the agent), already confirmed there: put them in and let the journey follow,
     * exactly as if the applicant had chosen them - the steps, sections and fields depend on the set-up answers.
     * answers: the saved answers; keys: the ones that changed (blank in answers = removed).
     */
    takeAnswers(answers, keys) {
        const S = this.S, before = clone(S.data), at = this.step().key;
        const none = (v) => v == null || v === '' || (typeof v === 'object' && !Object.keys(v).length); // false is an answer
        keys.forEach((k) => { if (none(answers[k])) delete S.data[k]; else S.data[k] = clone(answers[k]); });
        this.ensureData(); this.syncDerived();
        const imp = S.readOnly ? null : driverImpact(S.baseDef, before, S.data, (st, d) => this.describeData(st, d));
        const setupChanged = !!imp && imp.changes.length > 0;
        if (setupChanged) this.followDrivers(imp);
        this.resolveJourney();
        S.current = Math.max(0, this.steps().findIndex((st) => st.key === at)); // same step, or the set-up when it no longer applies
        if (!S.unlocked && !S.readOnly && this.isValid(0)) S.unlocked = true; // the set-up questions are answered
        if (setupChanged && imp.significant && S.unlocked) this.saveDraft(true); // keep the "check again" notes and the cleared declaration
    }
    /** View-model for the impact dialog */
    impactVm(imp) {
        const files = (u) => ((this.S.data.uploads || {})[u.key] || []).map((f) => f.name).join(', ');
        return {
            changes: imp.changes.map((c, i) => ({ key: 'c' + i, q: c.q, from: c.from, to: c.to })),
            hasAside: !!(imp.setAside.length || imp.docsAside.length),
            aside: imp.setAside.map((x) => ({ key: x.step.key, icon: 'minus', title: x.step.title, text: x.what }))
                .concat(imp.docsAside.map((u) => ({ key: 'd-' + u.key, icon: 'file', title: u.label, text: files(u) }))),
            hasAdded: !!(imp.added.length || imp.docsAdded.length),
            added: imp.added.map((x) => ({ key: x.step.key, icon: 'plus', title: x.step.title, text: 'new step to complete' }))
                .concat(imp.docsAdded.map((u) => ({ key: 'd-' + u.key, icon: 'file-text', title: u.label, text: 'new document' }))),
            hasRestored: !!imp.restored.length,
            restored: imp.restored.map((x) => ({ key: x.step.key, icon: 'repeat', title: x.step.title, text: x.what })),
            hasReview: !!imp.review.length,
            review: imp.review.map((x) => ({ key: x.step.key, icon: 'flag', title: x.step.title, text: x.why })),
            declarationReset: !!this.S.data.declaration
        };
    }
    /* Data set aside by the driving factors is removed on submit - only the final path is sent */
    purgeSetAside() {
        const keep = {};
        this.S.def.steps.forEach((st) => { keep[st.key] = st; });
        const d = this.S.data;
        this.S.baseDef.steps.forEach((st) => {
            if (keep[st.key]) return;
            if (st.type === 'form') (st.sections || []).forEach((sec) => (sec.fields || []).forEach((f) => { delete d[f.name]; }));
            if (st.type === 'officers') d.officers = [];
            if (st.type === 'share-capital') d.ownership = { classes: [], rows: ((d.ownership && d.ownership.rows) || []).filter((r) => r.kind === 'company') };
            if (st.type === 'ubo') { d.uboOther = []; d.uboConfirmed = false; }
            if (st.uploads) st.uploads.forEach((u) => { delete d.uploads[u.key]; });
        });
        // fields hidden on a kept step by the answers (e.g. proposed names for a branch) are not submitted either
        this.S.def.steps.forEach((st) => {
            const shown = allFields(st).map((f) => f.name), orig = this.S.baseDef.steps.filter((b) => b.key === st.key)[0];
            if (st.type === 'form' && orig) allFields(orig).forEach((f) => { if (shown.indexOf(f.name) < 0 && !f.derived) delete d[f.name]; });
        });
        if (!this.naRequired()) { delete d.nameCheck; delete d.arManual; }
        const docs = keep.documents, allDocs = this.S.baseDef.steps.filter((st) => st.key === 'documents')[0];
        if (docs && allDocs) allDocs.uploads.forEach((u) => { if (!docs.uploads.some((x) => x.key === u.key)) delete d.uploads[u.key]; });
        delete d.reviewFlags;
    }

    /* ================================================================ */
    /* Correction mode                                                   */
    /* ================================================================ */
    /* The submitted journey with the flagged steps open for correction, in their original order, + "Review & resubmit".
       Steps with nothing flagged stay in the journey as read-only context (ctx) so the applicant can still see them.
       A form step keeps only the flagged fields editable; a documents step only the returned slots. */
    correctionDef(def, corr) {
        const out = [];
        def.steps.forEach((st) => {
            const items = corr.items.filter((it) => it.step === st.key);
            if (!items.length) {
                // Stage 2 steps appear only when the Authority requested something on them
                if (st.type !== 'review' && st.type !== 'payment' && !isStage2(st)) out.push(Object.assign({}, st, { ctx: true, assumed: false }));
                return;
            }
            const c = Object.assign({}, st, { corrItems: items, assumed: false, desc: items.length + ' item' + (items.length > 1 ? 's' : '') + ' flagged by the Authority' });
            const whole = items.some((it) => it.scope === 'step');
            let fields = [], docs = [];
            items.forEach((it) => { fields = fields.concat(it.fields || []); docs = docs.concat(it.docs || []); });
            if (!whole && st.type === 'form' && fields.length) {
                const all = allFields(st);
                fields = this.withNamePairs(st, fields); // a flagged EN name also opens its Arabic name (and vice versa)
                const paired = (f) => !!(f.nameCheck || f.translitOf);
                c.sections = [{ key: 'correct', title: 'Correct ' + (fields.length > 1 ? 'these details' : 'this detail'), fields: all.filter((f) => fields.indexOf(f.name) > -1).map((f) => paired(f) ? f : Object.assign({}, f, { span: 2 })) }];
                c.corrContext = all.filter((f) => fields.indexOf(f.name) < 0);
            }
            if (!whole && st.type === 'documents' && docs.length) {
                c.uploads = st.uploads.filter((u) => docs.indexOf(u.key) > -1).map((u) => Object.assign({}, u, { required: true }));
                c.corrContext = st.uploads.filter((u) => docs.indexOf(u.key) < 0);
            }
            // a single record (one officer, one shareholder…), or single fields / documents of it: only those open
            if (!whole && RECORD_TYPES.indexOf(st.type) > -1 && items.every((it) => it.record)) c.recordCorr = true;
            // generated documents: only the returned documents take a new notarised copy
            if (st.type === 'doc-generation') { c.corrDocs = docs; c.docGenCorr = true; }
            out.push(c);
        });
        // keep the applicant's original step numbers; "Review & resubmit" takes the number of the review step
        // (sections and sub-sections included - they were numbered when the journey was resolved)
        const rv = def.steps.filter((st) => st.type === 'review')[0], last = def.steps[def.steps.length - 1] || {};
        const num = rv ? rv.num : (last.num || 0) + 1, lbl = rv ? rv.numLabel : String(num).padStart(2, '0');
        out.push({ key: 'resubmit', num, sub: 0, numLabel: lbl, marker: rv ? rv.marker : lbl, grp: null, title: 'Review & resubmit', desc: 'Check your changes and send them back', type: 'resubmit' });
        return Object.assign({}, def, { steps: out, numTotal: Math.max(def.numTotal || 0, num) });
    }
    /** Field names plus the other half of any EN/AR proposed-name pair, in form order */
    withNamePairs(st, names) {
        const out = names.slice();
        allFields(st).forEach((f) => {
            const mate = f.nameCheck ? f.nameCheck.ar : f.translitOf;
            if (mate && out.indexOf(f.name) > -1 && out.indexOf(mate) < 0) out.push(mate);
        });
        return out;
    }
    origStep(key) { return this.S.origDef.steps.filter((s2) => s2.key === key)[0]; }
    stepSlice(key, d) {
        const st = this.origStep(key);
        switch (st.type) {
            case 'officers': return d.officers;
            case 'share-capital': return d.ownership;
            case 'ubo': return [d.uboOther, !!d.uboConfirmed];
            case 'documents': return d.uploads;
            case 'form': { const o = {}; allFields(st).forEach((f) => { o[f.name] = d[f.name]; }); o.mainActivity = d.mainActivity; return o; }
            default: return null;
        }
    }
    /** A new file was uploaded for a returned document */
    docReplaced(k) { const b = this.S.base, d = this.S.data, old = ((b.uploads || {})[k] || []).map((f) => f.id); return ((d.uploads || {})[k] || []).some((f) => old.indexOf(f.id) < 0); }
    /** The record a correction item points at: { now, before } (either may be null) */
    corrRec(it) {
        const st = this.origStep(it.step), find = (d) => stepRecords(st, d).filter((r) => r.id === it.record.id)[0] || null;
        return { now: find(this.S.data), before: find(this.S.base) };
    }
    recFields(it) { const r = this.corrRec(it), rec = r.now || r.before; return it.scope === 'record' ? ((rec && rec.fields) || []).map((f) => f.name) : it.fields || []; }
    recDocs(it) { const r = this.corrRec(it), rec = r.now || r.before; return it.scope === 'record' ? ((rec && rec.docs) || []).map((x) => x.key) : it.docs || []; }
    corrChanged(it) {
        const d = this.S.data, b = this.S.base;
        if (it.record) {
            const r = this.corrRec(it), a = (r.now && r.now.values) || {}, z = (r.before && r.before.values) || {};
            return this.recFields(it).some((k) => !same(a[k], z[k]) || (k === 'mobile' && !same(a.dial, z.dial))) || this.recDocs(it).some((k) => this.docReplaced(k));
        }
        if (it.docs && it.docs.length) return it.docs.every((k) => this.docReplaced(k));
        if (it.fields && it.fields.length && it.scope !== 'step') return this.withNamePairs(this.origStep(it.step), it.fields).some((k) => !same(d[k], b[k]));
        return !same(this.stepSlice(it.step, d), this.stepSlice(it.step, b));
    }
    /* Done when the value / screen changed or a new file was uploaded. For details (not documents)
       the applicant may instead explain why no change is needed - never a dead end. */
    corrResolved(it) {
        const replied = !!trimv(this.S.data.corrResponses[it.id]);
        if (it.record) {
            if (it.scope === 'record') return this.corrChanged(it) || replied;
            const docsOk = (it.docs || []).every((k) => this.docReplaced(k)), hasFields = (it.fields || []).length > 0;
            return docsOk && (!hasFields || this.corrChanged(it) || replied);
        }
        if (it.docs && it.docs.length) return this.corrChanged(it);
        return this.corrChanged(it) || replied;
    }
    /** Only a new file resolves the item (no reply instead) */
    docOnly(it) { return !!(it.docs && it.docs.length && !(it.fields && it.fields.length) && it.scope !== 'record'); }
    corrItems() { return this.S.corr ? this.S.corr.items : []; }
    /** Stepper summary: every flagged item with what the applicant has done about it */
    corrSummaryVm() {
        const d = this.S.data;
        return this.corrItems().map((it) => {
            const i = this.indexOfKey(it.step), st = this.step(i) || {}, changed = this.corrChanged(it), replied = !!trimv(d.corrResponses[it.id]);
            const done = this.corrResolved(it), docOnly = this.docOnly(it);
            const how = !done ? (docOnly ? 'Upload a new file' : 'Change it, or reply to the reviewer')
                : docOnly ? 'New file uploaded' : changed ? (replied ? 'Changed · reply added' : 'Changed') : 'Reply sent - no change';
            return {
                key: it.id, index: i, target: 'corr-' + it.id, title: it.title, done, how,
                where: 'Step ' + this.numLabel(i) + ' · ' + (st.title || '') + (it.record ? ' › ' + it.record.name : ''),
                cls: 'cx-item ' + (done ? 'is-done' : 'is-pending') + (i === this.S.current ? ' is-here' : ''),
                icon: done ? 'check' : 'flag', aria: it.title + ', ' + (done ? 'corrected' : 'pending') + '. Go to step.'
            };
        });
    }
    corrDoneCount() { return this.corrItems().filter((it) => this.corrResolved(it)).length; }
    fieldDef(stepKey, name) { return allFields(this.origStep(stepKey)).filter((f) => f.name === name)[0] || null; }

    /** The Authority's comments for a step (correction panel) */
    corrPanelVm(st) {
        const b = this.S.base;
        return (st.corrItems || []).map((it) => {
            const ok = this.corrResolved(it);
            let prev = [];
            if (it.fields && it.scope !== 'step') {
                const shown = this.withNamePairs(this.origStep(it.step), it.fields).filter((k) => it.fields.indexOf(k) > -1 || !!trimv(b[k]));
                prev = shown.map((k) => { const f = this.fieldDef(it.step, k); return { key: k, label: 'You submitted' + (shown.length > 1 ? ' (' + (f ? f.label : k) + ')' : '') + ':', value: fmtVal(b[k]), isFile: false }; });
            }
            if (it.docs) prev = it.docs.flatMap((k) => (b.uploads[k] || []).map((f) => ({ key: k + f.id, label: 'Returned file:', value: f.name, isFile: true })));
            if (it.record) {
                const r = this.corrRec(it), rec = r.before || r.now, z = (rec && rec.values) || {}, fl = this.recFields(it);
                const shownF = it.scope === 'record' ? [] : fl; // a whole record: the record card below shows every value
                prev = shownF.map((k) => { const f = ((rec && rec.fields) || []).filter((x) => x.name === k)[0]; return { key: k, label: 'You submitted' + (shownF.length > 1 || (it.docs || []).length ? ' (' + (f ? f.label : k) + ')' : '') + ':', value: k === 'mobile' ? ((z.dial || '') + ' ' + (z.mobile || '')).trim() : fmtVal(z[k]), isFile: false }; })
                    .concat(this.recDocs(it).flatMap((k) => (b.uploads[k] || []).map((f) => ({ key: k + f.id, label: 'Returned file:', value: f.name, isFile: true }))));
            }
            return {
                id: it.id, key: it.id, focusKey: 'corr-' + it.id, title: it.title, comment: it.comment, officer: this.S.corr.officer,
                done: ok, cls: 'corr-item' + (ok ? ' is-done' : ''), icon: ok ? 'check' : 'flag', badgeCls: 'badge ' + (ok ? 'badge--success' : 'badge--warning'), badge: ok ? 'Done' : 'To correct',
                record: it.record ? it.record.name : '', recordKind: it.record ? it.record.kindLabel || '' : '',
                prev, canReply: !this.docOnly(it), response: this.S.data.corrResponses[it.id] || '', replyOpen: !!this.S.data.corrResponses[it.id], replyLabel: 'Your reply to: ' + it.title
            };
        });
    }
    diffRows(a, b, labels) {
        const out = [];
        Object.keys(labels).forEach((k) => { if (!same(a[k], b[k])) out.push({ field: k, label: labels[k], from: fmtVal(a[k]), to: fmtVal(b[k]) }); });
        return out;
    }
    /** "before → after" rows for one correction item (Review & resubmit) */
    changeSummary(it) {
        const d = this.S.data, b = this.S.base, st = this.origStep(it.step);
        let rows = [];
        if (it.record) {
            const r = this.corrRec(it), rec = r.now || r.before, a = (r.now && r.now.values) || {}, z = (r.before && r.before.values) || {}, labels = {};
            ((rec && rec.fields) || []).forEach((f) => { labels[f.name] = f.label; });
            this.recFields(it).forEach((k) => {
                const av = k === 'mobile' ? ((a.dial || '') + ' ' + (a.mobile || '')).trim() : a[k], zv = k === 'mobile' ? ((z.dial || '') + ' ' + (z.mobile || '')).trim() : z[k];
                if (!same(av, zv)) rows.push({ kind: 'diff', field: k, who: it.record.name, label: labels[k] || k, from: fmtVal(zv), to: fmtVal(av) });
            });
            this.recDocs(it).forEach((k) => { if (this.docReplaced(k)) rows.push({ kind: 'file', doc: k, text: (d.uploads[k] || []).map((f) => f.name).join(', ') }); });
        } else if (it.docs) it.docs.forEach((k) => rows.push({ kind: 'file', text: (d.uploads[k] || []).map((f) => f.name).join(', ') || '—' }));
        else if (st.type === 'form') {
            const labels = {};
            (it.scope === 'step' ? Object.keys(this.stepSlice(it.step, d)) : this.withNamePairs(this.origStep(it.step), it.fields)).forEach((k) => { const f = this.fieldDef(it.step, k); labels[k] = f ? f.label : k; });
            rows = this.diffRows(b, d, labels).map((r) => Object.assign({ kind: 'diff' }, r));
        } else if (st.type === 'officers') {
            const L2 = { name: 'Name', roles: 'Roles', mobile: 'Mobile', email: 'Email', passport: 'Passport number', nationality: 'Nationality' };
            d.officers.forEach((o) => {
                const old = b.officers.filter((x) => x.id === o.id)[0];
                if (!old) rows.push({ kind: 'text', strong: o.name, text: 'Added officer ' });
                else this.diffRows(old, o, L2).forEach((r) => rows.push(Object.assign({ kind: 'diff', who: o.name }, r)));
            });
            b.officers.forEach((o) => { if (!d.officers.some((x) => x.id === o.id)) rows.push({ kind: 'text', strong: o.name, text: 'Removed officer ' }); });
        } else if (this.corrChanged(it)) rows.push({ kind: 'text', text: st.title + ' updated' });
        const resp = trimv(d.corrResponses[it.id]);
        if (resp) rows.push({ kind: 'note', text: resp });
        return rows.map((r, i) => Object.assign({ key: it.id + '-' + i, isFile: r.kind === 'file', isDiff: r.kind === 'diff', isText: r.kind === 'text', isNote: r.kind === 'note' }, r));
    }
    /** What the applicant did about one item, kept in the correction log (app.corrections) when resubmitting:
        field / file changes with the value before and after, and the applicant's note. */
    corrRecord(it) {
        const d = this.S.data, b = this.S.base, st = this.origStep(it.step) || {}, changes = [];
        const docLabel = (k) => { const u = (st.uploads || []).filter((x) => x.key === k)[0]; if (u) return u.label; const g = ((d.docGen && d.docGen.docs) || []).filter((x) => x.key === k)[0]; if (g) return g.name; const rd = it.record && ((this.corrRec(it).now || {}).docs || []).filter((x) => x.key === k)[0]; return rd ? rd.label : k; };
        if (it.record) {
            this.changeSummary(it).forEach((r) => {
                if (r.kind === 'diff') changes.push({ kind: 'diff', field: r.field, who: r.who || '', label: r.label, from: r.from, to: r.to });
                else if (r.kind === 'file') changes.push({ kind: 'file', doc: r.doc, who: it.record.name, label: docLabel(r.doc), from: ((b.uploads || {})[r.doc] || []).map((f) => f.name).join(', ') || '—', to: r.text });
            });
        } else if (it.docs && it.docs.length) {
            it.docs.forEach((k) => {
                const names = (up) => ((up || {})[k] || []).map((f) => f.name).join(', ') || '—';
                changes.push({ kind: 'file', doc: k, label: docLabel(k), from: names(b.uploads), to: names(d.uploads) });
            });
        } else {
            this.changeSummary(it).forEach((r) => {
                if (r.kind === 'diff') changes.push({ kind: 'diff', field: r.field, who: r.who || '', label: r.label, from: r.from, to: r.to });
                else if (r.kind === 'text') changes.push({ kind: 'text', who: r.strong || '', label: r.text.trim(), from: '', to: '' });
            });
        }
        const changed = this.corrChanged(it), note = trimv(d.corrResponses[it.id]) || '';
        return {
            id: it.id, step: it.step, stepTitle: st.title || '', title: it.title, comment: it.comment || '',
            scope: it.scope || '', fields: it.fields || [], docs: it.docs || [], record: it.record || null,
            outcome: changed ? 'changed' : note ? 'note' : 'unchanged', changes: changed ? changes : [], note
        };
    }
    resubmitVm() {
        const total = this.corrItems().length, done = this.corrDoneCount();
        return {
            total, done,
            sub: done + ' of ' + total + ' items corrected' + (done < total ? ' - finish the rest to resubmit' : ' - ready to resubmit'),
            items: this.corrItems().map((it) => {
                const ok = this.corrResolved(it);
                return { key: it.id, title: it.title, where: (this.origStep(it.step) || {}).title || '', comment: it.comment, done: ok, cls: 'corr-sum' + (ok ? ' is-done' : ''), icon: ok ? 'check' : 'alert', goto: this.indexOfKey(it.step), changes: ok ? this.changeSummary(it) : [] };
            }),
            declaration: !!this.S.data.corrDeclaration,
            declarationError: !!(this.S.showErrors[this.S.current] && !this.S.data.corrDeclaration),
            officer: this.S.corr.officer
        };
    }
    indexOfKey(k) { const i = this.steps().findIndex((s) => s.key === k); return i < 0 ? 0 : i; }
    indexOfType(t) { const i = this.steps().findIndex((s) => s.type === t); return i < 0 ? 0 : i; }

    /* ================================================================ */
    /* Derived helpers                                                   */
    /* ================================================================ */
    steps() { return this.S.def.steps; }
    step(i) { return this.steps()[i == null ? this.S.current : i]; }
    reviewIndex() { return this.steps().findIndex((s) => s.type === 'review'); }
    roleRules(st) { return (st && st.roleRules) || DEFAULT_ROLE_RULES; }
    roleCount(role) { return this.S.data.officers.filter((o) => o.roles.indexOf(role) > -1).length; }
    companyName() {
        const d = this.S.data;
        if (!this.naRequired() && d.branchName) return d.branchName;
        const a = this.namesApproved() && this.nameApproval().approved;
        return (a && a.en) || d.name1En || 'Proposed company';
    }
    /* ================================================================ */
    /* Record values (record-level corrections)                          */
    /* ================================================================ */
    setRecordValue(stepKey, recId, name, value) {
        const d = this.S.data, st = this.origStep(stepKey);
        if (!st || this.isLocked(this.S.current)) return;
        if (st.type === 'officers') d.officers = d.officers.map((o) => (o.id === recId ? Object.assign({}, o, { [name]: value }) : o));
        else if (st.type === 'share-capital') {
            const own = clone(d.ownership);
            own.rows.forEach((r) => { if (r.id === recId) { r.d = Object.assign({}, r.d, { [name]: value }); r.name = fullName(r.kind, r.d) || r.name; } });
            d.ownership = own;
        } else if (st.type === 'ubo') d.uboOther = d.uboOther.map((u) => (u.id === recId ? Object.assign({}, u, { [name]: value }) : u));
        this.changed();
    }
    /** A record document was replaced: keep the record's own reference in step (shareholder passport copy) */
    syncRecordDoc(key, files) {
        const m = /^rec-(.+)-passport$/.exec(key), d = this.S.data;
        if (!m || !d.ownership) return;
        const own = clone(d.ownership);
        own.rows.forEach((r) => { if (r.id === m[1]) { if (files.length) r.d.passportDoc = files[0].name; else delete r.d.passportDoc; } });
        d.ownership = own;
    }
    /** View-model for the record correction cards (c-onb-record-correction) */
    recordCorrVm() {
        const st = this.step(), d = this.S.data, showErr = !!this.S.showErrors[this.S.current];
        if (!st || !st.recordCorr) return null;
        const byRec = {};
        st.corrItems.forEach((it) => { (byRec[it.record.id] = byRec[it.record.id] || []).push(it); });
        const errs = showErr ? this.validateStep(this.S.current).messages : [];
        const records = Object.keys(byRec).map((id) => {
            const items = byRec[id], r = this.corrRec(items[0]), rec = r.now || r.before;
            if (!rec) return null;
            let fl = [], dk = [];
            items.forEach((it) => { fl = fl.concat(this.recFields(it)); dk = dk.concat(this.recDocs(it)); });
            const whole = items.some((it) => it.scope === 'record');
            const fields = rec.fields.filter((f) => fl.indexOf(f.name) > -1 && visible(f, rec.values)).map((f) => {
                const e = errs.filter((m) => m.target === 'rec-' + id + '-' + f.name)[0];
                return { key: id + '-' + f.name, field: Object.assign({}, f, { readOnly: false, required: whole ? f.required : true, focusKey: 'rec-' + id + '-' + f.name }), error: e ? e.text.replace(/^[^:]+: /, '') : '' };
            });
            const context = rec.fields.filter((f) => fl.indexOf(f.name) < 0 && visible(f, rec.values))
                .map((f) => ({ key: id + '-c-' + f.name, label: f.label, value: f.name === 'mobile' ? ((rec.values.dial || '') + ' ' + (rec.values.mobile || '')).trim() || '—' : fmtVal(rec.values[f.name]) }));
            const docs = rec.docs.filter((x) => dk.indexOf(x.key) > -1).map((x) => ({ key: x.key, upload: { key: x.key, label: x.label, required: !whole, accept: ['pdf', 'png', 'jpg'], description: 'Upload a clear copy - the returned file is shown in the Authority’s comment above.' }, files: (d.uploads || {})[x.key] || [], invalid: showErr && !whole && !this.docReplaced(x.key) }));
            const done = items.every((it) => this.corrResolved(it));
            return { key: id, id, name: rec.name, kind: rec.kindLabel, icon: rec.icon, values: rec.values, fields, hasFields: fields.length > 0, docs, hasDocs: docs.length > 0,
                context, hasContext: context.length > 0, contextLabel: 'Other details of ' + rec.name + ' - no changes requested',
                whole, scopeText: whole ? 'Whole record returned - every detail below is open' : fields.length + docs.length + ' item' + (fields.length + docs.length > 1 ? 's' : '') + ' to correct',
                cls: 'rcx-card' + (done ? ' is-done' : ''), badge: done ? 'Corrected' : 'To correct', badgeCls: 'badge ' + (done ? 'badge--success' : 'badge--warning') };
        }).filter(Boolean);
        return { stepKey: st.key, records, title: records.length > 1 ? records.length + ' records to correct' : 'Record to correct' };
    }
    /* Derived values: the branch name is the parent's legal name + "(Branch)" */
    syncDerived() {
        const d = this.S.data;
        if (['branch-uae', 'branch-foreign'].indexOf(d.entity) > -1) d.branchName = trimv(d.parentName) ? trimv(d.parentName).replace(/\s*\(branch\)\s*$/i, '') + ' (Branch)' : '';
        else delete d.branchName;
    }
    own() { return analyse(this.S.data.ownership, this.companyName(), normalise(this.S.data).holders); }
    findField(name) {
        if (name === 'paymentMethod') return { name: 'paymentMethod', label: 'Payment option', type: 'radio', required: true };
        return allFields(this.step()).filter((f) => f.name === name)[0] || allFields(this.origStep(this.step().key) || {}).filter((f) => f.name === name)[0] || null;
    }

    /* Step validation - pure, returns { fields:{}, messages:[{text, target?, goto?}] } */
    validateStep(i) {
        const st = this.step(i), d = this.S.data, res = { fields: {}, messages: [] };
        if (st.type === 'resubmit') {
            this.steps().forEach((s2, j) => { if (s2.type !== 'resubmit' && !this.isValid(j)) res.messages.push({ text: s2.title + ' still has items to correct.', goto: j }); });
            if (!d.corrDeclaration) { res.fields.corrDeclaration = 1; res.messages.push({ text: 'Confirm the declaration to resubmit.', target: 'f-corrDeclaration' }); }
            return res;
        }
        if (st.type === 'stage2-submit') {
            this.steps().forEach((s2, j) => { if (s2.type !== 'stage2-submit' && !this.isValid(j)) res.messages.push({ text: s2.title + ' still has open items.', goto: j }); });
            if (this.notarizationActive()) res.messages.push({ text: this.notarizationBlockText(), goto: this.indexOfType('doc-generation') });
            if (!d.s2Declaration) { res.fields.s2Declaration = 1; res.messages.push({ text: 'Confirm the document declaration to submit Stage 2.', target: 'f-s2Declaration' }); }
            return res;
        }
        if (st.ctx) return res; // read-only context in corrections - nothing to validate
        // a returned record (or some of its fields / documents): only those are checked
        if (st.recordCorr) {
            st.corrItems.forEach((it) => {
                const r = this.corrRec(it), rec = r.now;
                if (rec) {
                    const flds = rec.fields.filter((f) => this.recFields(it).indexOf(f.name) > -1), errs = validateFields(flds, rec.values);
                    Object.keys(errs).forEach((k) => res.messages.push({ text: it.record.name + ': ' + errs[k], target: 'rec-' + rec.id + '-' + k }));
                }
                this.recDocs(it).forEach((k) => { if (it.scope !== 'record' && !this.docReplaced(k)) res.messages.push({ text: it.record.name + ': upload a new ' + ((((rec || {}).docs || []).filter((x) => x.key === k)[0] || {}).label || 'file').toLowerCase() + '.', target: 'up-' + k }); });
                if (!this.corrResolved(it) && (this.recFields(it).length || it.scope === 'record')) res.messages.push({ text: 'Correct “' + it.title + '”, or tell the reviewer why no change is needed.', target: 'corr-' + it.id });
            });
            return res;
        }
        // returned generated documents: a new signed and notarised copy for each
        if (st.docGenCorr) {
            (st.corrDocs || []).forEach((k) => { if (!this.docReplaced(k)) { const g = ((d.docGen && d.docGen.docs) || []).filter((x) => x.key === k)[0]; res.fields[k] = 1; res.messages.push({ text: 'Upload a new signed and notarised ' + (g ? g.name : 'copy') + '.', target: 'up-' + k }); } });
            return res;
        }
        if (st.type === 'drivers') {
            const n = normalise(d);
            visibleQuestions(n).forEach((q) => { if (!n[q.key] && !fixedOf(q, d)) res.messages.push({ text: 'Answer: ' + q.title, target: 'drv-' + q.key }); });
            return res;
        }
        if (!this.S.readOnly && d.reviewFlags && d.reviewFlags[st.key]) res.messages.push({ text: 'Check this step after your change to the set-up, then confirm it.', target: 'drv-review' });
        if (st.corrItems) st.corrItems.forEach((it) => {
            // returned documents are covered by the (required) upload slot's own message below
            if (!it.docs && !this.corrResolved(it)) res.messages.push({ text: 'Correct “' + it.title + '”, or tell the reviewer why no change is needed.', target: 'corr-' + it.id });
        });
        switch (st.type) {
            case 'form':
                st.sections.forEach((sec) => Object.assign(res.fields, validateFields(sec.fields || [], d)));
                this.ncDuplicates(st, d, res.fields);
                Object.keys(res.fields).forEach((k) => res.messages.push({ text: res.fields[k], target: 'f-' + k }));
                this.ncFields(st).forEach((f) => {
                    if (this.S.readOnly || !visible(f, d) || res.fields[f.name] || res.fields[f.nameCheck.ar]) return;
                    const v = this.ncView(f);
                    if (v.state === 'available') return;
                    res.messages.push({ text: v.state === 'taken' ? f.nameCheck.label + ' is not available - choose another name.' : 'Check that ' + f.nameCheck.label + ' is available.', target: 'nc-' + f.name });
                });
                break;
            case 'officers':
                if (!d.officers.length) res.messages.push({ text: 'Add at least one officer.' });
                this.roleRules(st).forEach((r) => { const n = this.roleCount(r[0]); if (n < r[1]) res.messages.push({ text: 'Appoint ' + r[2].replace(/^At least/, 'at least') + (r[1] > 1 ? ' (' + n + ' added)' : '') + '.' }); });
                // companies only: no person can be a shareholder
                if (normalise(d).holders === 'corporates') d.officers.filter((o) => (o.roles || []).indexOf('Shareholder') > -1).forEach((o) => res.messages.push({ text: o.name + ' has the Shareholder role, but you chose “' + optLabel('holders', 'corporates') + '”. Remove the role, or change your set-up answer.' }));
                break;
            case 'share-capital':
                this.own().blocking.forEach((c) => res.messages.push({ text: c[1], target: 'own-root' }));
                break;
            case 'ubo': {
                const oa = this.own();
                if (!oa.ubos.length && !d.uboOther.length) res.messages.push({ text: 'No individual reaches ' + THRESH + '% - declare the controlling person under “UBO by other means”.', target: 'ubo-other' });
                oa.ubos.forEach((u) => { if (u.pending) res.messages.push({ text: u.name + ': ' + u.pending + ' required detail(s) missing in the ownership structure.', goto: this.indexOfType('share-capital') }); });
                if (!d.uboConfirmed) { res.fields.uboConfirmed = 1; res.messages.push({ text: 'Confirm the beneficial ownership declaration.', target: 'f-uboConfirmed' }); }
                break;
            }
            case 'documents':
                (st.uploads || []).forEach((u) => {
                    if (u.required && !(d.uploads[u.key] || []).length) { res.fields[u.key] = 1; res.messages.push({ text: 'Upload ' + u.label + '.', target: 'up-' + u.key }); }
                });
                break;
            case 'review':
                if (!d.termsAccepted) { res.fields.termsAccepted = 1; res.messages.push({ text: 'Read and accept the Terms and Conditions.', target: 'f-termsAccepted' }); }
                if (!d.declaration) { res.fields.declaration = 'Please confirm the declaration to continue.'; res.messages.push({ text: 'Confirm the declaration.', target: 'f-declaration' }); }
                break;
            case 'doc-generation': this.validateDocGen(res); break;
            case 'payment':
                if (!d.paymentMethod) { res.fields.paymentMethod = 'Select a payment option.'; res.messages.push({ text: 'Select a payment option.', target: 'f-paymentMethod' }); }
                break;
            default:
        }
        return res;
    }
    isValid(i) { return this.validateStep(i).messages.length === 0; }

    /* ------------------------------------------------------------------
       Parallel completion model
         complete – every rule on the step passes          → "Completed"
         partial  – something entered, rules still open    → "In progress"
         empty    – nothing entered yet                    → "Not started"
       Step 1 must be complete to unlock the rest; then steps can be done
       in any order. Submission requires ALL steps complete.
       ------------------------------------------------------------------ */
    hasData(i) {
        const st = this.step(i), d = this.S.data;
        if (st.ctx) return false;
        if (st.corrItems) return st.corrItems.some((it) => this.corrChanged(it) || !!trimv(d.corrResponses[it.id]));
        switch (st.type) {
            case 'drivers': return !!d.entity;
            case 'form': return st.sections.some((sec) => (sec.fields || []).some((f) => !f.readOnly && f.default === undefined && filled(d[f.name])));
            case 'officers': return d.officers.length > 0;
            case 'share-capital': return this.own().hasData;
            case 'ubo': return d.uboOther.length > 0 || !!d.uboConfirmed;
            case 'documents': return (st.uploads || []).some((u) => (d.uploads[u.key] || []).length > 0);
            case 'doc-generation': return !!d.docGen || this.notarizationActive();
            case 'review': return !!(d.declaration || d.termsAccepted);
            case 'payment': return !!d.paymentMethod;
            case 'resubmit': return !!d.corrDeclaration;
            case 'stage2-submit': return !!d.s2Declaration;
            default: return false;
        }
    }
    stepStatus(i) { if (this.S.readOnly) return 'complete'; return this.isValid(i) ? 'complete' : this.hasData(i) ? 'partial' : 'empty'; }
    canGo(i) { return this.S.readOnly || i === 0 || (this.S.unlocked && !this.gate(i)); }
    /* No sequence gates: Stage 1 steps open once step 1 is answered; Stage 2 opens as a whole when Stage 1 is approved. */
    gate() { return null; }
    /** Why a step cannot be opened ({ label, title }), or null */
    lockInfo(i) {
        if (this.canGo(i)) return null;
        if (!this.S.unlocked) return { label: 'Locked · complete step 1', title: 'Complete step 1 first to unlock this step' };
        return this.gate(i);
    }
    /** Stepper wording that explains name approval and the document generation wait */
    stepNote(i) {
        const st = this.step(i);
        if (!st || !this.S.s2) return null;
        if (st.type === 'doc-generation' && this.notarizationActive()) {
            const ns2 = this.notarization().status;
            if (ns2 === 'Select a slot') return { label: 'Action needed · choose a notary slot', attention: true };
            if (ns2 === 'Appointment booked') return { label: 'Notary appointment ' + fmtD(this.notarySlot().date) };
            return { label: 'Notarization in progress' };
        }
        return null;
    }
    /** Read-only: a submitted application, or a step with no changes requested during corrections */
    isLocked(i) { const st = this.step(i); return !!this.S.readOnly || !!(st && st.ctx); }
    /** Next / previous step for the action bar - corrections skip the read-only context steps */
    adjacent(dir) {
        const steps = this.steps();
        let i = this.S.current + dir;
        if (this.S.corr) while (i >= 0 && i < steps.length && steps[i].ctx) i += dir;
        return i >= 0 && i < steps.length ? i : -1;
    }
    tally() {
        const t = { complete: 0, partial: 0, empty: 0, open: [] };
        this.steps().forEach((st, i) => { const s2 = this.stepStatus(i); t[s2]++; if (s2 !== 'complete') t.open.push(i); });
        return t;
    }
    openCount(i) { return this.validateStep(i).messages.length; }

    /* ---------- sections and sub-sections ---------- */
    /** "05" or "05.1" - the step's number as the applicant knows it (kept in corrections) */
    numLabel(i) { const st = this.step(i) || {}; return st.numLabel || String(i + 1).padStart(2, '0'); }
    numTotal() { return this.S.def.numTotal || this.steps().length; }
    /** Step indexes of the sub-sections of a group, in order */
    groupIndexes(key) { const out = []; this.steps().forEach((st, i) => { if (st.grp && st.grp.key === key) out.push(i); }); return out; }
    /** Sections (a group counts once, complete only when every sub-section is) */
    sectionTally() {
        const seen = {}, t = { done: 0, total: 0, open: 0 };
        this.steps().forEach((st, i) => {
            const id = st.grp ? 'g:' + st.grp.key : 's:' + i;
            if (!seen[id]) { seen[id] = { ok: true }; t.total++; }
            if (this.stepStatus(i) !== 'complete') seen[id].ok = false;
        });
        Object.keys(seen).forEach((k) => { if (seen[k].ok) t.done++; else t.open++; });
        return t;
    }

    /** Checklist rows (stepper checklist modal and the review step) */
    readinessVm() {
        return this.steps().map((st, i) => {
            const status = this.stepStatus(i), msgs = status === 'complete' ? [] : this.validateStep(i).messages;
            return {
                key: st.key, index: i, cls: 'readiness__item is-' + status,
                markerIcon: status === 'complete' ? 'check' : status === 'partial' ? 'edit' : 'alert',
                title: this.numLabel(i) + ' · ' + st.title,
                badgeCls: 'badge ' + (status === 'complete' ? 'badge--success' : status === 'partial' ? 'badge--warning' : 'badge--danger'),
                badge: STEP_STATUS_LABEL[status],
                open: msgs.slice(0, 3).map((m, j) => ({ key: 'm' + j, text: m.text })), hasOpen: msgs.length > 0,
                more: msgs.length > 3 ? '+' + (msgs.length - 3) + ' more' : '',
                showButton: status !== 'complete' && i !== this.S.current && this.canGo(i),
                buttonLabel: status === 'empty' ? 'Start' : 'Complete',
                youAreHere: i === this.S.current && status !== 'complete'
            };
        });
    }

    /* ================================================================ */
    /* Proposed names: Arabic transliteration + availability             */
    /* Result is stored per EN field in data.nameCheck and is only valid */
    /* while the EN + AR values it was checked with are unchanged.       */
    /* ================================================================ */
    ncFields(st) { return allFields(st).filter((f) => f.nameCheck); }
    ncView(f) {
        const d = this.S.data, en = trimv(d[f.name]), ar = trimv(d[f.nameCheck.ar]), r = (d.nameCheck || {})[f.name];
        if (this.S.ncBusy[f.name]) return { state: 'checking' };
        if (!en) return { state: 'idle' };
        if (!r) return { state: 'unchecked' };
        if (r.en !== en || r.ar !== ar) return { state: 'stale', r };
        return { state: r.available ? 'available' : 'taken', r };
    }
    ncPassed(st) { return this.ncFields(st).every((f) => !visible(f, this.S.data) || this.ncView(f).state === 'available'); }
    ncDuplicates(st, d, errs) {
        const seen = {};
        this.ncFields(st).forEach((f) => {
            const b = NameCheck.baseName(d[f.name]);
            if (!b) return;
            if (seen[b] && !errs[f.name]) errs[f.name] = f.nameCheck.label + ' must be different from ' + seen[b] + '.';
            seen[b] = seen[b] || f.nameCheck.label;
        });
    }
    /** Status row view-model (c-onb-name-check) */
    ncRowVm(f) {
        const v = this.ncView(f), b = NC_BADGE[v.state], d = this.S.data, arName = f.nameCheck.ar;
        const msgs = {
            idle: 'Enter the English name - we’ll transliterate it to Arabic and check it with the Registry.',
            unchecked: 'Review the Arabic name, then check availability.',
            checking: 'Checking the Registry for “' + trimv(d[f.name]) + '”…',
            stale: 'You changed the name after it was checked.',
            available: '“' + (v.r && v.r.en) + '” / ',
            taken: v.r && v.r.reason
        };
        return {
            name: f.name, focusKey: 'nc-' + f.name, state: v.state, cls: 'nc nc--' + v.state + ' span-2',
            badgeCls: 'badge badge--' + b[0], badge: b[1], message: msgs[v.state], isAvailable: v.state === 'available', arabic: v.r ? v.r.ar : '',
            arNote: trimv(d[arName]) ? (d.arManual[arName] ? 'Arabic edited by you' : 'Arabic transliterated automatically') : '',
            translitDisabled: !trimv(d[f.name]), locked: this.fieldLocked(f.name),
            checkDisabled: !(trimv(d[f.name]) && v.state !== 'available'), checking: v.state === 'checking',
            suggestions: v.state === 'taken' && v.r.suggestions ? v.r.suggestions.map((s) => ({ key: s, value: s })) : [],
            hasSuggestions: !!(v.state === 'taken' && v.r.suggestions && v.r.suggestions.length)
        };
    }
    /* pseudo API: transliterate EN → AR unless the user typed their own Arabic (force = Transliterate button) */
    ncTransliterate(f, force) {
        if (!f || this.fieldLocked(f.name)) return Promise.resolve();
        const d = this.S.data, arName = f.nameCheck.ar, en = trimv(d[f.name]);
        if (force) d.arManual[arName] = false;
        if (d.arManual[arName]) return Promise.resolve();
        if (!en) { d[arName] = ''; this.notify(); return Promise.resolve(); }
        return NameCheck.transliterate(en).then((res) => {
            if (trimv(d[f.name]) !== en || d.arManual[arName]) return; // superseded
            d[arName] = res.ar; this.changed(); this.notify();
        });
    }
    ncScheduleTranslit(f) {
        clearTimeout(this.ncTimers[f.name]);
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        this.ncTimers[f.name] = setTimeout(() => this.ncTransliterate(f, false), 500);
    }
    /* pseudo API: availability. Resolves to true when the name is available. */
    ncCheck(f) {
        if (!f || this.fieldLocked(f.name)) return Promise.resolve(false);
        const d = this.S.data, en = trimv(d[f.name]), ar = trimv(d[f.nameCheck.ar]);
        const arDef = this.findField(f.nameCheck.ar) || { name: f.nameCheck.ar, required: true, rule: 'arabic', label: f.nameCheck.label + ' (Arabic)' };
        const fieldErr = validateFields([f, arDef], d);
        const errs = {}; this.ncDuplicates(this.step(), d, errs); if (errs[f.name]) fieldErr[f.name] = errs[f.name];
        if (Object.keys(fieldErr).length) {
            this.S.fieldErrors = Object.assign({}, this.S.fieldErrors || {}, fieldErr);
            if (!ar && !fieldErr[f.name]) this.toast('Add the Arabic name first', 'Use “Transliterate” or type it yourself.', 'warning');
            this.notify();
            return Promise.resolve(false);
        }
        clearTimeout(this.ncTimers[f.name]);
        this.S.ncBusy[f.name] = true; this.notify();
        return NameCheck.checkAvailability(en, ar).then((r) => {
            this.S.ncBusy[f.name] = false;
            d.nameCheck[f.name] = { available: r.available, code: r.code, reason: r.reason, suggestions: r.suggestions || [], en, ar, checkedAt: r.checkedAt };
            this.changed(); this.notify();
            return r.available && trimv(d[f.name]) === en && trimv(d[f.nameCheck.ar]) === ar;
        }, () => {
            this.S.ncBusy[f.name] = false; this.notify();
            this.toast('Name check unavailable', 'The Registry did not respond. Try again in a moment.', 'warning');
            return false;
        });
    }
    /** Gate for Next: every proposed name must be available. Unchecked names are checked first.
        Resolves true to continue, false to stop (errors shown). */
    ncGate() {
        const st = this.step(), fields = this.ncFields(st).filter((f) => visible(f, this.S.data));
        if (this.S.readOnly || !fields.length || this.ncPassed(st)) return Promise.resolve(true);
        if (fields.some((f) => this.S.ncBusy[f.name])) { this.toast('Checking names…', 'Wait for the availability check to finish.', 'info'); return Promise.resolve(null); }
        const toCheck = fields.filter((f) => { const s2 = this.ncView(f).state; return (s2 === 'unchecked' || s2 === 'stale') && trimv(this.S.data[f.nameCheck.ar]); });
        const stop = () => { this.toast('Both names must be available', 'Check availability for each proposed name before continuing.', 'warning'); return false; };
        if (!toCheck.length) return Promise.resolve(stop());
        return Promise.all(toCheck.map((f) => this.ncCheck(f))).then(() => (this.ncPassed(this.step()) ? true : stop()));
    }

    /* ================================================================ */
    /* Values                                                            */
    /* ================================================================ */
    changed() { this.S.dirty = true; this.syncDerived(); }
    /** A value changed in the current step's form */
    setValue(name, value, fromInput) {
        if (this.fieldLocked(name)) return; // names with the Authority / approved: the UI is read-only, this is the backstop
        const d = this.S.data;
        d[name] = value;
        this.changed();
        if (this.S.fieldErrors) delete this.S.fieldErrors[name];
        // dependent dropdowns: clear a child value that is no longer offered
        allFields(this.step()).forEach((f) => {
            if (f.optionsBy && f.optionsBy.field === name && d[f.name] && optionsFor(f, d).every((o) => o.v !== d[f.name])) d[f.name] = '';
        });
        const f = this.findField(name);
        // proposed names: auto-transliterate EN → AR; typing Arabic yourself stops auto-fill for that name
        if (f && f.nameCheck && fromInput) this.ncScheduleTranslit(f);
        if (f && f.translitOf) d.arManual[name] = !!trimv(value);
    }
    setCorrResponse(id, text) { this.S.data.corrResponses[id] = text; this.changed(); }
    toggleActivity(name, forceRemove) {
        const d = this.S.data, sel = (d.activities || []).slice(), i = sel.indexOf(name);
        if (i > -1) {
            sel.splice(i, 1);
            if (d.mainActivity === name) d.mainActivity = sel.length === 1 ? sel[0] : '';
            this.toast('Activity removed', name);
        } else if (!forceRemove) {
            sel.push(name);
            if (!d.mainActivity) d.mainActivity = name; // first added becomes main; user can change
        }
        d.activities = sel; this.changed();
    }
    setMainActivity(name) { this.S.data.mainActivity = name; this.changed(); this.toast('Main activity set', name); }

    /* ================================================================ */
    /* Generated documents (templates pre-filled from the details)       */
    /* ================================================================ */
    generatedDocs() {
        const d = this.S.data, ent = d.entity || 'fzllc';
        if (ent !== 'fzllc') return ['Branch Registration Application Form', 'Board Resolution Template (open branch)', 'Power of Attorney Template (branch manager)'].concat(
            d.officers.filter((o) => o.roles.indexOf('General Manager') > -1).map((o) => o.name + ' Specimen Signature Template'));
        const out = ['Articles of Association Template', 'Valid Business License', 'Certificate of Incorporation'];
        const people = [];
        d.officers.forEach((o) => { if (people.indexOf(o.name) < 0) people.push(o.name); });
        const direct = this.own().direct;
        direct.forEach((s) => { if (s.kind === 'individual' && people.indexOf(s.name) < 0) people.push(s.name); });
        people.sort().forEach((n) => {
            const o = d.officers.filter((x) => x.name === n)[0];
            out.push(n + ' Individual Resolution Template');
            if (o && o.roles.indexOf('General Manager') > -1) out.push(n + ' Power of Attorney of General Manager Template');
            if (o && o.roles.indexOf('Legal Representative') > -1) out.push(n + ' Power of Attorney Template');
            out.push(n + ' Specimen Signature Template');
        });
        out.push('Extract of Shareholders');
        direct.filter((s) => s.kind === 'corporate').forEach((c) => out.push(c.name + ' Board Resolution Template', c.name + ' Power of Attorney of General Manager Template'));
        return out;
    }

    /* ================================================================ */
    /* Review summaries (plain view-models; no class instances leave)    */
    /* ================================================================ */
    shareSummaryVm() {
        const o = this.own();
        if (!o.hasData) return null;
        const b = o.model.by();
        const lvl = (r) => { let n = 0, c = r; while (c && c.parentId && c.parentId !== CID) { n++; c = b[c.parentId]; } return n; };
        return {
            classes: o.classes.map((c) => { const al = o.model.allocShares(c); return { key: c.id, type: c.type, currency: c.currency.split(' - ')[0], nominal: fmtN(c.nominal), issued: fmtN(c.issued), allocated: fp(c.issued ? (al / c.issued) * 100 : 0) }; }),
            owners: o.owners.map((r) => ({ key: r.id, name: (lvl(r) ? '↳ ' : '') + r.name, style: 'padding-inline-start:' + (24 + lvl(r) * 20) + 'px', type: r.kind === 'individual' ? 'Individual' : 'Corporate', share: fp(r.share), eff: fp(o.eff[r.id]) }))
        };
    }
    uboSummaryVm() {
        const o = this.own(), d = this.S.data;
        return {
            chips: o.ubos.map((u) => ({ key: u.id, text: u.name + ' · ' + fp(u.eff) + (u.direct ? '' : ' (indirect)') }))
                .concat(d.uboOther.map((u) => ({ key: u.id, text: u.name + ' · ' + u.basis }))),
            confirmed: !!d.uboConfirmed
        };
    }

    /* ================================================================ */
    /* Navigation, save, submit                                          */
    /* ================================================================ */
    goTo(i) {
        if (i < 0 || i >= this.steps().length || !this.canGo(i)) return false;
        this.S.current = i;
        if (i === this.reviewIndex()) this.S.returnToReview = false;
        return true;
    }
    showStepErrors() { this.S.showErrors[this.S.current] = true; }

    /** Next / Save & next / Create request & continue. Returns a Promise of { moved, created, message } */
    next() {
        const S = this.S;
        if (S.readOnly) return Promise.resolve({ moved: this.goTo(S.current + 1) });
        if (this.step().ctx) return Promise.resolve({ moved: this.goTo(this.adjacent(1)) });
        return this.ncGate().then((ok) => {
            if (ok === null) return { moved: false };
            if (!ok) { this.showStepErrors(); return { moved: false, errors: true }; }
            // Step 1 gate: must be complete to unlock the rest
            if (!S.unlocked) {
                if (!this.isValid(0)) { this.showStepErrors(); return { moved: false, errors: true }; }
                S.showErrors[0] = false;
                this.saveDraft(true);
                this.toast('Request ' + this.srNo() + ' created', 'All steps are now unlocked - complete them in any order.');
                return { moved: this.goTo(1) };
            }
            // Parallel mode: never block navigation; save and report what is still open
            const open = this.openCount(S.current), title = this.step().title, had = this.hasData(S.current);
            const target = S.returnToReview ? this.reviewIndex() : S.corr ? this.adjacent(1) : Math.min(S.current + 1, this.steps().length - 1);
            S.returnToReview = false;
            this.saveDraft(true);
            if (!this.canGo(target)) { // Review & Payment wait for Document Generation
                const g = this.lockInfo(target);
                this.showStepErrors();
                this.toast('Saved - ' + this.step(target).title + ' is not open yet', g ? g.title : '', 'info');
                return { moved: false, errors: true };
            }
            if (open && had) this.toast('Saved - step still in progress', '“' + title + '” has ' + open + ' open item' + (open > 1 ? 's' : '') + '. Come back any time.', 'info');
            return { moved: this.goTo(target) };
        });
    }

    saveDraft(silent) {
        const S = this.S;
        if (S.readOnly) return;
        const now = new Date(), time = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
        S.lastSaved = time; S.dirty = false;
        const wasLocked = !S.unlocked;
        if (!S.unlocked && this.isValid(0)) S.unlocked = true; // drafts save without validation; unlock once step 1 is complete
        this.store.saveDraft(S.draftKey, { data: S.data, current: S.current, unlocked: S.unlocked, savedAt: time });
        if (wasLocked && S.unlocked && !silent) this.toast('All steps unlocked', 'Set-up is complete - you can now work on any step.', 'info');
        if (!S.corr) this.store.saveApp({ updatedOn: todayIso(), applicant: this.applicantName() });
        if (!silent) this.toast(S.corr ? 'Progress saved' : 'Draft saved', S.corr ? 'Nothing is sent to the Authority until you resubmit.' : 'Resume any time from My application.');
    }
    applicantName() { const d = this.S.data; return (!this.naRequired() && d.branchName) || d.name1En || d.fullName || (this.S.req && this.S.req.applicant) || ''; }

    /** Submission gate. Returns { blocked: true } (errors flagged) or a Promise of the result */
    submit() {
        const S = this.S, t = this.tally();
        if (!S.corr && this.notarizationActive() && t.open.indexOf(this.indexOfType('doc-generation')) < 0) t.open.push(this.indexOfType('doc-generation'));
        if (t.open.length) {
            t.open.forEach((i) => { S.showErrors[i] = true; });
            return { blocked: true, correction: !!S.corr };
        }
        S.submitting = true;
        const wait = (ms) => new Promise((r) => {
            // eslint-disable-next-line @lwc/lwc/no-async-operation
            setTimeout(r, ms);
        });
        if (S.corr) return wait(900).then(() => this.resubmitCorrections());
        if (S.s2) return wait(1000).then(() => this.submitStage2());
        this.purgeSetAside(); // sections / documents that are not part of the final path are not submitted
        return wait(1100).then(() => {
            const today = todayIso();
            const card = S.data.paymentMethod === 'Online Payment';
            this.store.log({ who: 'You', icon: 'send', title: 'Stage 1 submitted', text: (card ? 'NER fee paid online · ' : 'Wire transfer invoice generated · ') + this.fees().totalLabel + ' (licence fee waived for the first year).' });
            this.store.setScenarioLabel('review');
            this.store.saveApp({ status: 'Under review', stage: 1, submittedOn: today, requestedOn: today, applicant: this.applicantName(), fees: this.fees() });
            this.store.saveDraft(S.req.id, { data: S.data, current: 0, unlocked: true, savedAt: '' });
            S.req = this.store.getApp();
            S.submitted = true; S.submitting = false; S.dirty = false;
            this.toast('Request ' + this.srNo() + ' submitted');
            return { submitted: true };
        });
    }
    /* Stage 2 documents go to the Authority for the final review */
    submitStage2() {
        const S = this.S, data = clone(S.data);
        const nGen = ((data.docGen && data.docGen.docs) || []).length;
        const nSup = S.def.steps.filter((st) => st.type === 'documents').reduce((a, st) => a + (st.uploads || []).filter((u) => ((data.uploads || {})[u.key] || []).length).length, 0);
        delete data.s2Declaration;
        this.store.saveDraft(S.req.id, { data, current: 0, unlocked: true, savedAt: '' });
        this.store.saveDraft(S.draftKey, null);
        this.store.log({ who: 'You', icon: 'send', title: 'Stage 2 documents submitted', text: nGen + ' notarised document' + (nGen === 1 ? '' : 's') + ' · ' + nSup + ' supporting document' + (nSup === 1 ? '' : 's') + '.' });
        this.store.setScenarioLabel('stage2Review');
        this.store.saveApp({ status: 'Under review', stage: 2, stage2SubmittedOn: todayIso(), updatedOn: todayIso() });
        S.req = this.store.getApp();
        S.submitted = true; S.submitting = false; S.dirty = false; S.stage2Done = true;
        this.toast('Stage 2 submitted', 'Your documents are with the Authority for the final review.');
        return { submitted: true };
    }
    /* Corrections go back: the corrected data becomes the application data, the correction is closed
       and the applicant's notes are kept in the history for the reviewer. */
    resubmitCorrections() {
        const S = this.S, items = this.corrItems(), notes = items.filter((it) => trimv(S.data.corrResponses[it.id])).length;
        const docs = S.corr.stage === 2;
        const data = clone(S.data); delete data.corrDeclaration;
        this.store.saveDraft(S.req.id, { data, current: 0, unlocked: true, savedAt: '' });
        this.store.saveDraft(S.draftKey, null);
        const log = closeRound(S.req, S.corr, docs ? 'documents' : 'correction', items.map((it) => this.corrRecord(it)));
        const round = log[log.length - 1], nChanged = round.items.filter((x) => x.outcome === 'changed').length;
        this.store.log({ who: 'You', icon: 'send', title: (docs ? 'Document corrections resubmitted' : 'Corrections resubmitted') + ' · ' + round.label,
            text: nChanged + ' of ' + items.length + ' items changed' + (notes ? ' · ' + notes + ' note' + (notes > 1 ? 's' : '') + ' for the reviewer' : '') + '.',
            round: round.no, phase: 'resubmitted' });
        this.store.setScenarioLabel(docs ? 'stage2Review' : 'resubmitted');
        this.store.saveApp({ status: 'Under review', stage: docs ? 2 : 1, correction: null, corrections: log });
        S.resubmitted = { officer: S.corr.officer, docs, items: items.map((it) => ({ key: it.id, title: it.title })) };
        S.req = this.store.getApp();
        S.submitted = true; S.submitting = false; S.dirty = false;
        this.toast('Corrections resubmitted', 'Application ' + this.srNo() + ' is under review again.');
        return { resubmitted: true };
    }

    /* ================================================================ */
    /* Fees (calculated locally)                                         */
    /* ================================================================ */
    fees() {
        const f = calculateFees(this.S.data);
        const m = (n) => 'AED ' + Number(n).toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
        return Object.assign(f, {
            lines: f.lines.map((l) => Object.assign({}, l, {
                amountLabel: l.waived ? 'Waived' : m(l.amount), originalLabel: l.waived ? m(l.originalAmount) : '',
                rowCls: l.waived ? 'is-waived' : ''
            })),
            netLabel: m(f.net), vatLabel: m(f.vat), totalLabel: m(f.total), vatPct: Math.round(f.vatRate * 100) + '%',
            hasVat: f.vatRate > 0, hasWaiver: f.waived > 0, waivedLabel: m(f.waived)
        });
    }

    /* ================================================================ */
    /* Name approval - part of the Stage 1 review (no separate request). */
    /* The Authority approves and reserves one proposed name when it     */
    /* approves Stage 1. Record: app.nameApproval { status: 'Approved',  */
    /*   approved: { key, label, en, ar }, reservationNo, reservedUntil, */
    /*   decidedOn, decidedBy }                                          */
    /* ================================================================ */
    nameApproval() { return (this.S.req && this.S.req.nameApproval) || null; }
    /** 'none' | 'Approved' */
    naStatus() { const a = this.nameApproval(); return a ? a.status : 'none'; }
    naApplies() { return false; } // no separate name request any more
    /** Name approval is needed for a new company; a branch takes its parent's name + "(Branch)" */
    naRequired() { return NAME_APPROVAL.appliesTo.indexOf(this.S.data.entity) > -1; }
    /** Document Generation may start: the name is approved (Stage 1 approved), or no approval is needed (branch) */
    namesReady() { return !this.naRequired() || this.namesApproved(); }
    namesApproved() { return this.naStatus() === 'Approved'; }
    namesLocked() { return false; }
    fieldLocked() { return false; }
    driverLocked() { return false; }
    /** Proposed names as they stand now ([{ key, label, en, ar }]) */
    currentNames() {
        const d = this.S.data, out = [];
        allFields(this.origStep('initial') || {}).filter((f) => f.nameCheck && visible(f, d)).forEach((f) => {
            out.push({ key: f.name.replace(/En$/, ''), label: f.nameCheck.label, en: trimv(d[f.name]), ar: trimv(d[f.nameCheck.ar]) });
        });
        return out;
    }
    /** Panel under the proposed names: how names are approved (draft), or the approved reservation (after Stage 1) */
    nameApprovalVm() {
        if (!this.naRequired()) return null;
        const a = this.nameApproval();
        if (a && a.status === 'Approved') {
            const names = this.currentNames().map((n) => {
                const ok = a.approved && a.approved.key === n.key;
                return { key: n.key, label: n.label, en: n.en || '—', ar: n.ar, cls: 'na-name' + (ok ? ' is-approved' : ' is-not-chosen'), approved: ok, tag: ok ? 'Approved & reserved' : 'Not used' };
            });
            return { focusKey: 'na-panel', status: 'Approved', cls: 'na-panel is-approved', badge: 'Approved & reserved', badgeCls: 'badge badge--success', icon: 'check-circle',
                title: '“' + a.approved.en + '” is approved and reserved', text: 'Approved with Stage 1. This name is reserved for your company and is used on your generated documents.',
                names, hasNames: true, hasRequest: false, comment: '', prevReasons: [], hasReasons: false, showSubmit: false, canSubmit: false, blockers: [], hasBlockers: false, demo: false, demoNames: [],
                meta: [{ key: 'dec', label: 'Approved', value: fmtD(a.decidedOn) + ' · ' + (a.decidedBy || NAME_APPROVAL.authority) }, { key: 'rsv', label: 'Reservation', value: a.reservationNo, mono: true }, { key: 'until', label: 'Reserved until', value: fmtD(a.reservedUntil) }], hasMeta: true };
        }
        return null;
    }

    /* ================================================================ */
    /* Document Generation step                                          */
    /* Opens once a name is approved. The system generates the pack from */
    /* the approved name and the details (SIMULATED); each generated     */
    /* document has its own placeholder for the signed + notarised copy. */
    /* data.docGen { generatedAt, sig, docs: [{ key, name, file }] }      */
    /* ================================================================ */
    /** Documents that are generated and come back signed & notarised (Authority-issued items excluded) */
    docPack() {
        return this.generatedDocs().filter((n) => !/^(Valid Business License|Certificate of Incorporation)$/.test(n)).map((n) => {
            const name = n.replace(/ Template$/, '').replace(/ Template \(/, ' (');
            return { key: 'gen-' + slug(name), name, file: name.replace(/[^\w]+/g, '_') + '.pdf' };
        });
    }
    /** Fingerprint of everything the documents are generated from - a change makes them stale */
    docSig() {
        const d = this.S.data, a = this.nameApproval();
        return hashOf(JSON.stringify([this.naRequired() && a && a.approved ? a.approved.en : this.companyName(), d.entity, this.docPack().map((x) => x.key),
            (d.officers || []).map((o) => [o.name, o.roles, o.passport, o.nationality]), d.ownership || null, d.activities || [], d.mainActivity || '', d.parentName || '', d.zone || '', d.building || '']));
    }
    docGenStale() { const g = this.S.data.docGen; return !!g && !this.S.readOnly && !this.S.corr && g.sig !== this.docSig(); }
    hideDocGen() { return !this.S.s2 && (this.S.readOnly || !!this.S.corr) && !this.S.data.docGen; }
    /** The step's upload placeholders as an uploads list (review summary, impact dialog) */
    withDocUploads(def) {
        const g = this.S.data.docGen;
        return Object.assign({}, def, { steps: def.steps.map((st) => (st.type !== 'doc-generation' ? st : Object.assign({}, st, {
            uploads: g ? g.docs.map((x) => ({ key: x.key, label: x.name + ' - signed & notarised', required: true })) : [] }))) });
    }
    validateDocGen(res) {
        const d = this.S.data, ns = this.naStatus(), g = d.docGen;
        if (!this.namesReady()) { res.messages.push({ text: 'Document Generation opens when the Authority approves Stage 1 and reserves your name.' }); return; }
        if (!g) { res.messages.push({ text: 'Generate your documents.', target: 'dg-generate' }); return; }
        if (this.docGenStale()) { res.messages.push({ text: 'Your details changed after the documents were generated - regenerate them.', target: 'dg-generate' }); return; }
        if (this.notarizationActive()) { res.messages.push({ text: this.notarizationBlockText(), target: 'dg-ntr' }); return; }
        g.docs.forEach((x) => {
            if (!(d.uploads[x.key] || []).length) { res.fields[x.key] = 1; res.messages.push({ text: 'Upload the signed and notarised ' + x.name + '.', target: 'up-' + x.key }); }
        });
    }
    /** SIMULATED generation (latency only). Regenerating clears the uploaded copies - they no longer match. */
    generateDocs() {
        const S = this.S, d = S.data;
        if (!this.namesReady() || S.genBusy || this.notarizationActive()) return Promise.resolve(false);
        const again = !!d.docGen;
        S.genBusy = true; this.notify();
        return new Promise((r) => {
            // eslint-disable-next-line @lwc/lwc/no-async-operation
            setTimeout(r, 1400);
        }).then(() => {
            if (again) d.docGen.docs.forEach((x) => { delete d.uploads[x.key]; });
            d.docGen = { generatedAt: todayIso(), sig: this.docSig(), docs: this.docPack(), version: again ? (d.docGen.version || 1) + 1 : 1 };
            S.genBusy = false;
            this.changed();
            this.resolveJourney();
            this.saveDraft(true);
            this.toast(again ? 'Documents regenerated' : 'Documents generated', d.docGen.docs.length + ' documents for ' + this.companyName() + (again ? ' · upload the new notarised copies' : ''));
            return true;
        });
    }
    docGenVm() {
        const S = this.S, d = S.data, ro = this.isLocked(S.current), g = d.docGen, ns = this.naStatus(), a = this.nameApproval();
        const ntr = this.notarization(), active = this.notarizationActive(), showErr = !!S.showErrors[S.current];
        const vm = { readOnly: ro, busy: !!S.genBusy, companyName: this.companyName() };
        if (!ro && !this.namesReady()) {
            return Object.assign(vm, { blocked: { icon: 'lock', title: 'Opens when Stage 1 is approved', text: 'Your documents are generated with your approved company name, so this step opens once the Authority approves Stage 1 and reserves your name.', cta: '', goIndex: 0, badge: 'Stage 2', badgeCls: 'badge badge--neutral' } });
        }
        const approved = this.naRequired() && a && a.approved ? a.approved : null;
        vm.branchName = !this.naRequired() && d.branchName ? d.branchName : '';
        vm.approved = approved ? { en: approved.en, ar: approved.ar, rsv: a.reservationNo, until: fmtD(a.reservedUntil) } : null;
        if (!g) {
            const pack = this.docPack();
            return Object.assign(vm, { notGenerated: !ro, empty: ro, preview: pack.map((x) => ({ key: x.key, name: x.name })), previewCount: pack.length + ' documents', generateCls: 'btn btn-primary' + (S.genBusy ? ' is-loading' : '') });
        }
        const inNtr = (k) => active && (ntr.docs || []).some((x) => x.key === k);
        const st = this.step(), corrDocs = st && st.docGenCorr ? st.corrDocs || [] : null;
        const docs = g.docs.filter((x) => !corrDocs || corrDocs.indexOf(x.key) > -1).map((x, i) => {
            const files = d.uploads[x.key] || [], fromNtr = files.length && files[0].source === 'notarization';
            const locked = inNtr(x.key);
            return {
                key: x.key, n: i + 1, name: x.name, file: x.file, files, done: files.length > 0,
                cls: 'dg-doc' + (files.length ? ' is-done' : '') + (locked ? ' is-ntr' : ''),
                upload: { key: x.key, label: 'Signed & notarised copy', required: true, accept: ['pdf'], description: 'Upload the copy that has been signed by the people named in it and notarised.' },
                uploadReadOnly: ro || locked, locked, lockText: locked ? 'Being notarised under ' + ntr.id + ' - the notarised copy will appear here when the request is completed.' : '',
                source: fromNtr ? 'Notarised by the Document Notarization service · ' + (files[0].ref || '') : '',
                invalid: showErr && !files.length && !locked,
                returned: !!corrDocs, returnedText: corrDocs ? 'Returned by the Authority - upload a new signed and notarised copy.' : ''
            };
        });
        const done = docs.filter((x) => x.done).length, missing = docs.filter((x) => !x.done).length;
        const others = corrDocs ? g.docs.length - docs.length : 0;
        return Object.assign(vm, {
            generated: true, docs, stale: this.docGenStale(), version: g.version || 1, corr: !!corrDocs,
            corrNote: corrDocs ? docs.length + ' returned document' + (docs.length > 1 ? 's' : '') + ' below. ' + (others ? 'Your other ' + others + ' notarised document' + (others > 1 ? 's are' : ' is') + ' accepted and stay' + (others > 1 ? '' : 's') + ' as submitted.' : '') : '',
            summary: done + ' of ' + docs.length + ' notarised copies uploaded', generatedOn: fmtD(g.generatedAt),
            regenerateCls: 'btn btn-secondary btn-sm' + (S.genBusy ? ' is-loading' : ''), canRegenerate: !ro && !active && !corrDocs, uploadedCount: done,
            ntr: corrDocs ? null : this.notarizationVm(missing)
        });
    }

    /* ================================================================ */
    /* Sub-service: Document Notarization (optional)                      */
    /* app.notarization { id, status: Submitted | In progress | Completed */
    /*   | Cancelled, createdOn, docs[] }. While Submitted / In progress  */
    /* the onboarding application cannot be submitted. On completion the */
    /* notarised documents are placed in the upload placeholders.        */
    /* ================================================================ */
    notarization() { return (this.S.req && this.S.req.notarization) || null; }
    notarizationActive() { const n = this.notarization(); return !!n && NOTARIZATION_SERVICE.activeStatuses.indexOf(n.status) > -1; }
    /** Plain-language state of the notarization request, for sentences ("… is waiting for you to choose a slot") */
    ntrPhrase() {
        const n = this.notarization();
        return { Submitted: 'waiting for the Authority to offer appointment slots', 'Select a slot': 'waiting for you to choose an appointment slot', 'Appointment booked': 'booked for ' + (n.slot ? this.slotText(this.notarySlot()) : 'an appointment'), 'In progress': 'with the notary' }[n.status] || n.status.toLowerCase();
    }
    notarizationBlockText() { const n = this.notarization(); return 'Document Notarization request ' + n.id + ' is ' + this.ntrPhrase() + ' - wait for it to complete, or cancel it and upload the notarised documents yourself.'; }
    /** The slot the customer chose (or null) */
    notarySlot() { const n = this.notarization(); return (n && n.slot && (n.slots || []).find((x) => x.key === n.slot)) || null; }
    slotText(x) { return x ? weekday(x.date) + ' ' + fmtD(x.date) + ', ' + x.time : ''; }
    /** Customer picks one of the slots the Authority offered */
    selectNotarySlot(key) {
        const n = this.notarization();
        if (!n || n.status !== 'Select a slot' || this.S.readOnly) return false;
        const x = (n.slots || []).find((y) => y.key === key);
        if (!x) return false;
        const again = !!n.bookedOn;
        this.saveNotarization({ slot: key, status: 'Appointment booked', bookedOn: todayIso() },
            { who: 'You', icon: 'calendar', title: again ? 'Notary appointment changed' : 'Notary appointment booked', text: n.id + ' · ' + this.slotText(x) });
        this.notice('info', 'calendar', 'Notary appointment ' + (again ? 'changed to ' : 'booked for ') + this.slotText(x) + ' (' + n.id + ')', 'ntr');
        this.toast(again ? 'Appointment changed' : 'Appointment booked', this.slotText(x) + ' · ' + NOTARIZATION_SERVICE.slotVenue);
        return true;
    }
    /** Re-open the slot choice (allowed until the notary starts) */
    changeNotarySlot() {
        const n = this.notarization();
        if (!n || n.status !== 'Appointment booked') return false;
        this.saveNotarization({ status: 'Select a slot' }, null);
        this.toast('Choose a different slot', 'Your current slot is kept until you confirm another one.', 'info');
        return true;
    }
    /** Demo: the Authority's slot offer */
    offerSlots(n) {
        const base = n.createdOn || todayIso(), out = [], times = ['10:00 – 10:30', '13:30 – 14:00', '09:00 – 09:30'];
        let d = base;
        [2, 2, 3].slice(0, NOTARIZATION_SERVICE.slotCount).forEach((gap, i) => { d = workday(addDays(d, gap)); out.push({ key: 's' + (i + 1), date: d, time: times[i % times.length] }); });
        return out;
    }
    saveNotarization(patch, log) { // log may be null (no timeline entry)
        this.store.saveApp({ notarization: Object.assign({}, this.notarization() || {}, patch) });
        if (log) this.store.log(log);
        this.S.req = this.store.getApp();
    }
    createNotarization() {
        const d = this.S.data, g = d.docGen;
        if (!this.namesReady() || !g || this.docGenStale() || this.notarizationActive()) return false;
        const docs = g.docs.filter((x) => !(d.uploads[x.key] || []).length).map((x) => ({ key: x.key, name: x.name }));
        if (!docs.length) { this.toast('Nothing to notarise', 'Every document already has a notarised copy.', 'info'); return false; }
        const prev = this.notarization(), seq = ((prev && prev.seq) || 0) + 1;
        const id = this.nextSrNo();
        this.store.saveApp({ notarization: { id, seq, service: NOTARIZATION_SERVICE.code, parent: this.srNo(), status: 'Submitted', createdOn: todayIso(), docs } });
        this.store.log({ who: 'You', icon: 'file-check', title: NOTARIZATION_SERVICE.name + ' requested', text: id + ' · ' + docs.length + ' document' + (docs.length > 1 ? 's' : '') + ' to notarise.' });
        this.notice('info', 'file-check', NOTARIZATION_SERVICE.name + ' ' + id + ' created - submission on hold until it is completed', 'ntr');
        this.S.req = this.store.getApp();
        this.saveDraft(true);
        this.toast('Notarization request ' + id + ' created', 'Your application can be submitted once it is completed or cancelled.');
        return true;
    }
    cancelNotarization() {
        if (!this.notarizationActive()) return false;
        const n = this.notarization();
        this.notice('info', 'x-circle', n.id + ' cancelled - upload notarised documents yourself', 'ntr');
        this.saveNotarization({ status: 'Cancelled', closedOn: todayIso() }, { who: 'You', icon: 'x-circle', title: NOTARIZATION_SERVICE.name + ' cancelled', text: n.id + ' - documents to be uploaded directly.' });
        this.toast('Notarization request cancelled', 'Upload the signed and notarised documents yourself.', 'info');
        return true;
    }
    /** DEMONSTRATION ONLY - stands in for the notary's work: 'progress' or 'complete' (returns the notarised copies) */
    simulateNotarization(to) {
        const n = this.notarization();
        if (!this.notarizationActive()) return;
        if (to === 'slots') {
            if (n.status !== 'Submitted') return;
            const slots = this.offerSlots(n);
            this.saveNotarization({ status: 'Select a slot', slots, slotsOn: todayIso(), slot: null }, { who: 'Authority', icon: 'calendar', title: slots.length + ' notary appointment slots offered', text: n.id + ' - choose one in Document Generation.' });
            this.notice('warning', 'calendar', 'Choose a notary appointment slot for ' + n.id + ' - ' + slots.length + ' options offered', 'ntr');
            this.toast('Appointment slots offered', 'The Authority offered ' + slots.length + ' slots - choose one to book your notary appointment.', 'info');
            return;
        }
        if (to === 'progress' && n.status !== 'Appointment booked') return;
        if (to === 'complete' && ['Appointment booked', 'In progress'].indexOf(n.status) < 0) return;
        if (to === 'progress') { this.saveNotarization({ status: 'In progress' }, { who: 'Authority', icon: 'clock', title: 'Notarization in progress', text: n.id }); this.notice('info', 'clock', 'The notary is working on ' + n.id, 'ntr'); this.toast('Notarization in progress', n.id, 'info'); return; }
        const d = this.S.data, docs = (n.docs || []).filter((x) => d.docGen && d.docGen.docs.some((y) => y.key === x.key));
        docs.forEach((x, i) => {
            d.uploads[x.key] = [{ id: 'ntr-' + n.id + '-' + i, name: x.name.replace(/[^\w]+/g, '_') + '_notarised.pdf', size: 380000 + i * 23000, type: 'application/pdf', date: todayIso(), progress: 100, source: 'notarization', ref: n.id }];
        });
        this.saveNotarization({ status: 'Completed', closedOn: todayIso() }, { who: 'Authority', icon: 'file-check', title: NOTARIZATION_SERVICE.name + ' completed', text: n.id + ' · ' + docs.length + ' notarised document' + (docs.length > 1 ? 's' : '') + ' added to your application.' });
        this.notice('success', 'file-check', n.id + ' completed - ' + docs.length + ' notarised documents added', 'ntr');
        this.changed();
        this.saveDraft(true);
        this.toast('Notarised documents received', docs.length + ' document' + (docs.length > 1 ? 's' : '') + ' added from ' + n.id + '.');
    }
    notarizationVm(missing) {
        const n = this.notarization(), active = this.notarizationActive(), ro = this.isLocked(this.S.current);
        const base = { name: NOTARIZATION_SERVICE.name, code: NOTARIZATION_SERVICE.code, description: NOTARIZATION_SERVICE.description, time: NOTARIZATION_SERVICE.processingTime, focusKey: 'dg-ntr' };
        if (!n) return Object.assign(base, { none: true, canCreate: !ro && !this.docGenStale() && missing > 0, createHint: missing ? missing + ' document' + (missing > 1 ? 's' : '') + ' without a notarised copy would be included.' : 'Every document already has a notarised copy.' });
        const tone = { Submitted: 'info', 'Select a slot': 'warning', 'Appointment booked': 'info', 'In progress': 'info', Completed: 'success', Cancelled: 'neutral' }[n.status];
        const picking = n.status === 'Select a slot', booked = this.notarySlot();
        const slots = (n.slots || []).map((x, i) => ({ key: x.key, n: 'Option ' + (i + 1), day: weekday(x.date), date: fmtD(x.date), time: x.time, current: x.key === n.slot,
            aria: 'Option ' + (i + 1) + ': ' + this.slotText(x) + (x.key === n.slot ? ' (your current slot)' : '') }));
        return Object.assign(base, {
            exists: true, id: n.id, status: n.status, active, badgeCls: 'badge badge--' + tone, cls: 'dg-ntr is-' + slug(n.status),
            created: 'Requested ' + fmtD(n.createdOn) + (n.closedOn ? ' · ' + (n.status === 'Completed' ? 'completed ' : 'cancelled ') + fmtD(n.closedOn) : ''),
            docs: (n.docs || []).map((x) => ({ key: x.key, name: x.name })), docsLabel: (n.docs || []).length + ' document' + ((n.docs || []).length > 1 ? 's' : ''),
            blockText: active ? 'Your application cannot be submitted while this request is open. When it is completed, the notarised documents appear in the upload slots below.' : '',
            closedText: n.status === 'Completed' ? 'The notarised documents were added to the upload slots below.' : n.status === 'Cancelled' ? 'Upload the signed and notarised documents yourself, or request notarization again.' : '',
            canCancel: active && !ro, canCreate: !active && !ro && !this.docGenStale() && missing > 0,
            /* appointment slots offered by the Authority */
            picking: picking && !ro, slots, slotCount: slots.length, slotsOn: n.slotsOn ? fmtD(n.slotsOn) : '', rebooking: picking && !!n.bookedOn,
            waitingSlots: n.status === 'Submitted', venue: NOTARIZATION_SERVICE.slotVenue, slotNote: NOTARIZATION_SERVICE.slotNote, duration: NOTARIZATION_SERVICE.slotDuration,
            appointment: booked && (n.status === 'Appointment booked' || n.status === 'In progress' || n.status === 'Completed') ? { day: booked.day || weekday(booked.date), date: fmtD(booked.date), time: booked.time, text: this.slotText(booked) } : null,
            canChangeSlot: n.status === 'Appointment booked' && !ro,
            demo: active && !ro && !picking, demoSlots: n.status === 'Submitted', demoInProgress: n.status === 'Appointment booked', demoComplete: n.status === 'Appointment booked' || n.status === 'In progress'
        });
    }

    /* ================================================================ */
    /* Linked requests - name approval + Document Notarization, shown    */
    /* together: a strip in the stepper head (every step), a side panel  */
    /* (timeline, impact, actions), hold reasons on locks / action bar,  */
    /* and a notification for every event (header bell).                 */
    /* ================================================================ */
    /** Notification in the header bell; req = the linked request it opens */
    notice(kind, icon, title, req) {
        const app = this.store.getApp(), id = 'nt-' + ((app.notices || []).length + 1) + '-' + slug(title).slice(0, 24);
        this.store.saveApp({ notices: (app.notices || []).concat([{ id, kind, icon, title, time: todayIso(), unread: true, req }]) });
    }
    lrSeen() { return this.store.getPref('lrSeen', {}); }
    /** Hide a finished request's strip (completed / approved) once the applicant has seen it */
    dismissLinked(key) {
        const it = this.linkedItems(true).filter((x) => x.key === key)[0];
        if (!it || !it.seenKey) return;
        this.store.setPref('lrSeen', Object.assign({}, this.lrSeen(), { [it.seenKey]: true }));
    }
    /** All linked requests with their current state (includeSeen → also dismissed ones) */
    linkedItems(includeSeen) {
        const out = [], seen = this.lrSeen(), n = this.notarization();
        if (n && n.status !== 'Cancelled') {
            const done = n.status === 'Completed';
            const pick = n.status === 'Select a slot', bk = n.status === 'Appointment booked';
            out.push({ key: 'ntr', icon: done ? 'file-check' : pick || bk ? 'calendar' : 'clock', title: NOTARIZATION_SERVICE.name, ref: n.id, status: n.status, tone: done ? 'success' : pick ? 'warning' : 'info',
                line: done ? (n.docs || []).length + ' notarised document' + ((n.docs || []).length > 1 ? 's' : '') + ' added to your application'
                    : pick ? 'Action needed - choose 1 of ' + (n.slots || []).length + ' appointment slots' : bk ? 'Appointment ' + this.slotText(this.notarySlot()) : 'Submission on hold until completed or cancelled',
                goAct: 'ntr-goto', where: 'Document Generation › ' + NOTARIZATION_SERVICE.name, hold: !done, seenKey: done ? 'ntr:' + n.id + ':done' : null });
        }
        return out.filter((x) => includeSeen || !x.seenKey || !seen[x.seenKey]);
    }
    /** Strip in the stepper head. A submitted application shows its (finished) sub-requests for reference, not dismissible. */
    linkedVm() {
        const sub = this.S.readOnly || !!this.S.corr;
        const items = this.linkedItems(sub).map((x) => Object.assign({}, x, {
            cls: 'lr-item is-' + x.tone, badgeCls: 'badge badge--' + x.tone, dismissible: !sub && !!x.seenKey,
            viewAria: 'Details of ' + x.title + ' ' + x.ref, goAria: x.ref + ' ' + x.title + ', ' + x.status + '. Go to ' + x.where, dismissAria: 'Hide ' + x.title + ' from this list'
        }));
        return items.length ? { items, title: items.length > 1 ? 'Linked requests' : 'Linked request', parentRef: this.srNo(), count: String(items.length) } : null;
    }
    /** Side panel: one request in full - what it means for the application, timeline, details, actions */
    requestPanelVm(key) {
        const editable = !this.S.readOnly && !this.S.corr;
        if (key === 'ntr') {
            const n = this.notarization();
            if (!n) return null;
            const s2 = n.status, active = this.notarizationActive(), d = this.S.data, steps = [];
            steps.push({ key: 'c', state: 'is-done', icon: 'send', title: 'Request created', text: fmtD(n.createdOn) + ' · ' + (n.docs || []).length + ' documents' });
            if (s2 === 'Cancelled') steps.push({ key: 'x', state: 'is-flag', icon: 'x-circle', title: 'Cancelled', text: fmtD(n.closedOn) });
            else {
                const slot = this.notarySlot(), order = ['Submitted', 'Select a slot', 'Appointment booked', 'In progress', 'Completed'], at = order.indexOf(s2);
                steps.push({ key: 'o', state: at === 0 ? 'is-now' : 'is-done', icon: 'calendar', title: at === 0 ? 'Waiting for appointment slots' : 'Slots offered', text: at === 0 ? 'The Authority offers ' + NOTARIZATION_SERVICE.slotCount + ' slots, usually within one working day' : fmtD(n.slotsOn) + ' · ' + (n.slots || []).length + ' options' });
                steps.push({ key: 's', state: at === 1 ? 'is-action' : at > 1 ? 'is-done' : 'is-later', icon: 'check', title: at === 1 ? 'Choose your slot' : 'Appointment booked', text: at === 1 ? 'Action needed - pick one in Document Generation' : at > 1 && slot ? this.slotText(slot) : '' });
                steps.push({ key: 'p', state: at === 3 ? 'is-now' : at > 3 ? 'is-done' : 'is-later', icon: 'clock', title: 'Notarised by the notary', text: at < 3 ? 'After your appointment' : '' });
                steps.push(s2 === 'Completed' ? { key: 'd', state: 'is-done', icon: 'file-check', title: 'Notarised documents returned', text: fmtD(n.closedOn) + ' · added to Document Generation' }
                    : { key: 'd', state: 'is-later', icon: 'file-check', title: 'Notarised documents returned', text: 'Expected within ' + NOTARIZATION_SERVICE.processingTime });
            }
            const facts = [{ key: 'c', label: 'Requested', value: fmtD(n.createdOn) }, { key: 'n', label: 'Documents', value: String((n.docs || []).length) },
                n.closedOn ? { key: 'x', label: s2 === 'Completed' ? 'Completed' : 'Cancelled', value: fmtD(n.closedOn) } : { key: 'e', label: 'Expected', value: 'Within ' + NOTARIZATION_SERVICE.processingTime },
                this.notarySlot() ? { key: 'a', label: 'Appointment', value: this.slotText(this.notarySlot()) } : null,
                this.notarySlot() ? { key: 'v', label: 'Venue', value: NOTARIZATION_SERVICE.slotVenue } : null,
                { key: 's', label: 'Service', value: NOTARIZATION_SERVICE.code, mono: true }].filter(Boolean);
            const impact = s2 === 'Select a slot' ? { tone: 'warning', icon: 'calendar', title: 'Action needed - choose your appointment', items: ['The Authority offered ' + (n.slots || []).length + ' notary appointment slots. Choose one in Document Generation.', 'Submission of ' + (n.parent || this.srNo()) + ' stays on hold until this request is completed or cancelled.', NOTARIZATION_SERVICE.slotNote] }
                : active ? { tone: 'info', icon: 'lock', title: 'Your application is on hold', items: ['You can keep working on your application, but you cannot submit it while this request is open.', 'When it is completed, the notarised documents appear in Document Generation automatically.', 'Prefer to use your own notary? Cancel this request and upload the notarised copies yourself.'] }
                : s2 === 'Completed' ? { tone: 'success', icon: 'check-circle', title: 'Done - nothing on hold', items: ['The notarised documents were added to Document Generation. Check them, then continue to Review & Payment.'] }
                    : { tone: 'neutral', icon: 'info', title: 'Cancelled', items: ['Have the documents notarised yourself and upload the notarised copies in Document Generation, or request notarization again.'] };
            return this.panelShape({ key, icon: 'file-check', title: NOTARIZATION_SERVICE.name, ref: n.id, status: s2,
                where: 'Document Generation › ' + NOTARIZATION_SERVICE.name, goAct: 'ntr-goto', parentRef: n.parent || this.srNo(), tone: s2 === 'Select a slot' ? 'warning' : active ? 'info' : s2 === 'Completed' ? 'success' : 'neutral',
                sub: 'Sub-request of ' + (n.parent || this.srNo()), impact, steps, facts, listTitle: 'Documents in this request',
                summary: s2 === 'Select a slot' ? 'The Authority offered ' + (n.slots || []).length + ' appointment slots - choose one to book your visit to the notary.'
                    : s2 === 'Submitted' ? 'Waiting for the Authority to offer notary appointment slots. Submission of ' + (n.parent || this.srNo()) + ' is on hold until this request is completed or cancelled.'
                    : s2 === 'Appointment booked' ? 'Your notary appointment is booked for ' + this.slotText(this.notarySlot()) + '. Submission of ' + (n.parent || this.srNo()) + ' is on hold until this request is completed or cancelled.'
                    : active ? 'The notary is preparing your documents. Submission of ' + (n.parent || this.srNo()) + ' is on hold until this request is completed or cancelled.' : s2 === 'Completed' ? 'The notarised documents were returned to your application.' : 'This request was cancelled.',
                list: (n.docs || []).map((x) => { const f = (d.uploads || {})[x.key] || [], back = f.length && f[0].ref === n.id; return { key: x.key, title: x.name, sub: back ? f[0].name : '', tag: back ? 'Returned' : active ? 'With the notary' : '' }; }),
                primary: s2 === 'Select a slot' && editable ? { act: 'ntr-goto', label: 'Choose a slot', icon: 'calendar' } : { act: 'ntr-goto', label: 'Go to Document Generation', icon: 'arrow-right', secondary: active },
                cancel: editable && active,
                demo: !editable || !active ? [] : s2 === 'Submitted' ? [{ key: 'sl', label: 'Offer ' + NOTARIZATION_SERVICE.slotCount + ' appointment slots', act: 'ntr-simulate', to: 'slots' }]
                    : s2 === 'Select a slot' ? [] : (s2 === 'Appointment booked' ? [{ key: 'pr', label: 'Mark in progress', act: 'ntr-simulate', to: 'progress' }] : []).concat([{ key: 'cp', label: 'Complete - return documents', act: 'ntr-simulate', to: 'complete' }]),
                demoLabel: 'Demo · simulate the notary' });
        }
        return null;
    }
    panelShape(p) {
        const nowAt = p.steps.findIndex((s2) => s2.state === 'is-now' || s2.state === 'is-action');
        return Object.assign({ sub: '', comment: '', reasons: [], facts: [], cancel: false, demo: [], summary: '' }, p, {
            heroCls: 'lr-hero is-' + p.tone, badgeCls: 'badge badge--' + p.tone, impactCls: 'alert alert--' + (p.impact.tone === 'neutral' ? 'plain' : p.impact.tone),
            impactItems: p.impact.items.map((t, i) => ({ key: 'i' + i, text: t })),
            steps: p.steps.map((s2, i) => Object.assign({}, s2, { cls: 'lr-track__item ' + s2.state + (nowAt > -1 && i > nowAt ? ' is-ahead' : ''), n: String(i + 1) })),
            facts: (p.facts || []).map((f) => Object.assign({ mono: false }, f)),
            hasList: (p.list || []).length > 0, hasReasons: (p.reasons || []).length > 0, hasDemo: (p.demo || []).length > 0,
            demo: (p.demo || []).map((x) => Object.assign({}, x, { cls: 'btn btn-sm ' + (x.danger ? 'btn-danger-ghost' : 'btn-secondary') }))
        });
    }
    /** Why the applicant cannot move on to Review / Payment right now (action bar) */
    holdVm() {
        if (!this.S.s2) return null;
        const k = this.indexOfType('doc-generation');
        if (this.step(k).type !== 'doc-generation' || this.S.current < k) return null;
        if (this.notarizationActive()) { const n = this.notarization(); return { icon: n.status === 'Select a slot' ? 'calendar' : 'lock', text: 'Submission on hold - ' + NOTARIZATION_SERVICE.name + ' ' + n.id + ' is ' + this.ntrPhrase(), key: 'ntr', link: n.status === 'Select a slot' ? 'Choose a slot' : 'View request', act: n.status === 'Select a slot' ? 'ntr-goto' : 'lr-view' }; }
        return null;
    }

    /* Officer form fields (modal) */
    officerFields() { return OFFICER_FIELDS; }
    isEmpty(v) { return isEmpty(v); }
}

export { APP_ID, CID, THRESH, fp, fmtN };
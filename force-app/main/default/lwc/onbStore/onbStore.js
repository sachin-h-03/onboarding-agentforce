/* =====================================================================
   Store - the application the portal shows, read and written synchronously.

   Two modes:
   - Sample (guests, static build): predefined scenarios kept in this
     browser tab's sessionStorage (falls back to memory). Like the
     prototype, every new visit starts from the configured scenario.
   - Real (signed-in applicant): one Service_Request__c loaded with
     useRecord(). Kept in memory only; every change is reported to the
     onChange listener, which saves it to Salesforce (see
     customerOnboardingPortal). snapshot() gives what to save.
   ===================================================================== */
import { APP_ID, APP_SR, MOCK_TODAY, SCENARIOS, serviceTitle, DIAL_CODES, todayIso } from './storeSeed';

const KEY = 'cma.onb.portal.v4'; // v4: two-stage application
const PREFS_KEY = 'cma.onb.portal.prefs'; // language and read notifications, in real mode
let mem = null;
let listener = null;

function clone(x) { return x == null ? x : JSON.parse(JSON.stringify(x)); }
function read() {
    try {
        const s = window.sessionStorage.getItem(KEY);
        return s ? JSON.parse(s) : null;
    } catch (e) {
        return mem; // storage blocked (e.g. strict privacy settings) - keep state in memory for this page
    }
}
function write(st) {
    if (st && st.real) {
        try { window.sessionStorage.setItem(PREFS_KEY, JSON.stringify(st.prefs || {})); } catch (e) { /* storage blocked */ }
        if (listener) listener();
        return;
    }
    mem = st;
    try { window.sessionStorage.setItem(KEY, JSON.stringify(st)); } catch (e) { /* storage blocked - memory only */ }
}
function readPrefs() {
    try { return JSON.parse(window.sessionStorage.getItem(PREFS_KEY)) || null; } catch (e) { return null; }
}
function parse(json, fallback) {
    if (!json) return fallback;
    try { return JSON.parse(json) || fallback; } catch (e) { return fallback; }
}
/** Answers saved outside the form (by the agent) in the form's shape: a mobile given with its country code
    ("+971501234567") is split into contactDial and the number, as the phone field shows them. */
function formShape(data) {
    const m = data && typeof data.contactMobile === 'string' ? data.contactMobile.replace(/[\s\-()]/g, '') : null;
    if (!m) return data;
    const s = m.indexOf('00') === 0 ? '+' + m.slice(2) : m;
    if (s.charAt(0) !== '+') { data.contactMobile = s; return data; }
    const code = DIAL_CODES.filter((c) => s.indexOf(c) === 0)[0];
    if (code) { data.contactDial = code; data.contactMobile = s.slice(code.length); }
    return data;
}
/** The request number without its prefix (SR-00000012 → 00000012): the key of the drafts, like the sample APP_ID */
function numberOf(srNo) { return String(srNo || '').replace(/^\D+/, '') || String(srNo || ''); }

function seed(key) {
    const sc = SCENARIOS[key] || SCENARIOS.draft;
    return {
        scenario: SCENARIOS[key] ? key : 'draft',
        prefs: {},
        app: {
            id: APP_ID, srNo: APP_SR, service: 'company-registration', title: serviceTitle(), applicant: 'Silverline Technologies FZ LLC',
            requestedOn: '2026-11-18', submittedOn: '2026-11-18', updatedOn: MOCK_TODAY, status: sc.status, stage: sc.stage || 1, stage1: clone(sc.stage1) || null,
            correction: clone(sc.correction) || null, corrections: clone(sc.corrections) || [], payment: clone(sc.payment) || null, transfer: clone(sc.transfer) || null, history: clone(sc.history) || [],
            // the name approved with Stage 1, and the optional Document Notarization sub-service (Stage 2)
            nameApproval: clone(sc.nameApproval) || null, notarization: clone(sc.notarization) || null
        },
        // a draft starts on step 1 with nothing chosen; the other steps unlock once it is answered
        drafts: { [APP_ID]: { data: clone(sc.data), current: 0, unlocked: sc.status !== 'Draft', savedAt: '' } }
    };
}

let state = null;
function st() { if (!state) state = read(); return state; }

const store = {
    /** Load (or create) the session state. `scenario` forces a scenario (deep link / design attribute on first visit). */
    init(defaultScenario, forceScenario) {
        state = read();
        if (state && state.real) state = null; // never left in session storage, but be safe
        if (forceScenario && SCENARIOS[forceScenario]) { state = seed(forceScenario); write(state); }
        else if (!state) { state = seed(defaultScenario); write(state); }
        return state;
    },
    scenario() { return st().scenario; },
    setScenario(key) {
        const prefs = (st() && st().prefs) || {};
        state = seed(key);
        state.prefs = { lang: prefs.lang }; // language survives a scenario switch, as in the prototype
        write(state);
    },
    setScenarioLabel(key) { st().scenario = key; write(st()); },
    getApp() { return clone(st().app); },
    saveApp(patch) { st().app = Object.assign({}, st().app, clone(patch)); write(st()); },
    log(entry) { st().app.history = (st().app.history || []).concat([Object.assign({ at: todayIso() }, clone(entry))]); write(st()); },
    getDraft(key) { return clone((st().drafts || {})[key]) || null; },
    saveDraft(key, payload) {
        st().drafts = st().drafts || {};
        if (payload == null) delete st().drafts[key];
        else st().drafts[key] = clone(payload);
        write(st());
    },
    getPref(k, d) { const v = (st().prefs || {})[k]; return v === undefined ? d : v; },
    setPref(k, v) { st().prefs = st().prefs || {}; st().prefs[k] = v; write(st()); },
    reset(defaultScenario) { state = seed(defaultScenario); write(state); },

    /* ------------------------------------------------ real mode ------------------------------------------------ */
    isReal() { return !!(state && state.real); },
    /** Called after every change in real mode */
    onChange(fn) { listener = fn; },
    /**
     * Show one Service_Request__c (as OnbPortalController returns it). Portal_State__c holds the app record and
     * the form progress; Application_Data__c the answers; Correction_Draft__c the correction in progress.
     */
    useRecord(rec) {
        const saved = parse(rec.stateJson, {}), appState = saved.app || {}, id = numberOf(rec.srNo);
        const prefs = (state && state.prefs) || readPrefs() || {};
        const data = formShape(parse(rec.dataJson, {}));
        const app = Object.assign({ service: 'company-registration', title: serviceTitle(), requestedOn: rec.createdOn, updatedOn: rec.createdOn, history: [], corrections: [] },
            appState, { id, sfId: rec.id, srNo: rec.srNo, status: rec.status, stage: rec.stage === 2 ? 2 : 1 }); // the stage is the Authority's (Stage__c)
        if (!app.applicant) app.applicant = data.name1En || '';
        const drafts = { [id]: Object.assign({ current: 0, unlocked: rec.status !== 'Draft', savedAt: '' }, saved.draft || {}, { data }) };
        const corr = parse(rec.corrDraftJson, null);
        if (corr) drafts[id + '-corr'] = corr;
        state = { real: true, scenario: 'real', prefs, app, drafts };
        return state;
    },
    /** What real mode saves: answers, app record, form progress, correction in progress and status */
    snapshot() {
        const s = st(), app = clone(s.app), id = app.id, main = (s.drafts || {})[id] || {};
        const meta = { current: main.current || 0, unlocked: !!main.unlocked, savedAt: main.savedAt || '' };
        const sfId = app.sfId, status = app.status;
        delete app.id; delete app.sfId; delete app.srNo; delete app.status; // kept on the record itself
        return { sfId, status, data: clone(main.data) || {}, state: { app, draft: meta }, corrDraft: clone((s.drafts || {})[id + '-corr']) || null };
    },
    /** Take values Salesforce holds into the application (e.g. stored history entries) without reporting a change */
    mergeApp(patch) { const s = st(); s.app = Object.assign({}, s.app, clone(patch)); },
    /** Replace answers in the main draft (agent changes picked up from Salesforce) without reporting a change */
    mergeData(values, removed) {
        const s = st(), d = (s.drafts || {})[s.app.id];
        if (!d) return;
        d.data = formShape(Object.assign({}, d.data, clone(values)));
        (removed || []).forEach((k) => { delete d.data[k]; });
    }
};

export default store;
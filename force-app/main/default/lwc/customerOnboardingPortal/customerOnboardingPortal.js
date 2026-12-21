import { LightningElement, api } from 'lwc';
import { loadStyle } from 'lightning/platformResourceLoader';
import ONBOARDING_ASSETS from '@salesforce/resourceUrl/onboardingAssets';

import store from 'c/onbStore';
import { Journey, openRound } from 'c/onbEngine';
import { stepperVm, stepHeaderVm, actionsVm, driversVm, reviewBlocks } from 'c/onbViewModels';
import { SERVICE, DEFINITION, NAME_APPROVAL, applyJourney } from 'c/onbServiceConfig';
import { GUIDELINES, GUIDELINES_NOTE, RETURNED_STATUSES, GUIDED_TOURS, TOUR_LABELS, STAGE2_OPEN, INFO } from 'c/onbContentConfig';
import { USER, NOTIFICATIONS, SCENARIOS, todayIso, useRealToday } from 'c/onbDummyData';
import { fmtDate, download, focusKey, money, licenceNo } from 'c/onbUtils';
import { invoiceTotal } from 'c/onbRules';
import getMyRequests from '@salesforce/apex/OnbPortalController.getMyRequests';
import createRequest from '@salesforce/apex/OnbPortalController.createRequest';
import saveRequest from '@salesforce/apex/OnbPortalController.saveRequest';
import markOpened from '@salesforce/apex/OnbPortalController.markOpened';
import getJourney from '@salesforce/apex/OnbPortalController.getJourney';

const VIEWS = ['home', 'application', 'payment', 'service', 'officer'];

/* Draft answers compared with Salesforce's copy: empty values ('', [], {}, null) count as the same. */
function blank(v) {
    if (v === null || v === undefined || v === '') return true;
    if (Array.isArray(v)) return v.length === 0;
    return typeof v === 'object' && Object.keys(v).length === 0;
}
function sameValue(a, b) { return blank(a) ? blank(b) : !blank(b) && JSON.stringify(a) === JSON.stringify(b); }
function parse(json, fallback) {
    if (!json) return fallback;
    try { return JSON.parse(json) || fallback; } catch (e) { return fallback; }
}
const ACTIVE_KEY = 'cma.onb.portal.activeRequest'; // the request shown, kept for this browser tab
const SAVE_DELAY = 700; // ms: changes made together are saved together
/* Window events of the Messaging for In-App and Web chat (the Entity Concierge agent) on the site page. A message in the
   conversation - usually the agent's reply, sent after its actions have saved - makes the portal read Salesforce at
   once instead of waiting for the next 5-second check. The payload is not needed (the site's security layer may hide
   it), so an event that never fires costs nothing. */
const CHAT_EVENTS = ['onEmbeddedMessageSent', 'onEmbeddedMessagingConversationClosed', 'onEmbeddedMessagingWindowMinimized'];
const CHAT_REFRESH = [0, 1500, 4000]; // ms after a chat message: now, and twice more in case the save lands just after

/** How many Authority decisions a request's stored portal state has seen (raised by OnbOfficerController). */
function authorityRevOf(rec) { try { const st = JSON.parse(rec.stateJson || '{}'); return (st.app && st.app.authorityRev) || 0; } catch (e) { return 0; } }
/** One application at a time: the newest request that is not cancelled (Salesforce sends only that one; this is a guard). */
const CLOSED = ['Cancelled'];
function openOnly(list) { return (list || []).filter((r) => CLOSED.indexOf(r.status) < 0).slice(0, 1); }

/**
 * c-customer-onboarding-portal - the Customer Onboarding Portal (entry point, exposed to Experience Builder).
 *
 * Owns application-level state and orchestrates the child components:
 *   views         home · application (draft / read-only / correction) · payment · service details
 *   state         c/onbStore + c/onbEngine Journey for the application form
 *   child events  one composed "onbaction" event { act, ... } and "onbtoast"
 * Two data sources:
 *   sample  guests (public site) and the static build: predefined scenarios in the browser session (c/onbDummyData)
 *   real    a signed-in applicant: their Service_Request__c records through OnbPortalController. Every store change is
 *           saved back (scheduleSave); the agent's answers are picked up by polling (pollReal). See "Real requests".
 * Configuration is local either way (c/onbServiceConfig, c/onbContentConfig).
 */
export default class CustomerOnboardingPortal extends LightningElement {
    /* Experience Builder properties */
    @api defaultScenario = 'draft';
    @api hideScenarioSwitcher = false;
    @api hideHeader = false;
    @api keepThemeMargins = false; // true → stay inside the theme's content column
    @api businessPortalUrl = '';

    ready = false;
    bleedStyle = '';
    version = 0;            // bumped after every state change → re-render
    view = 'home';
    app = {};
    j = null;               // Journey (application view only)
    oj = null;              // read-only Journey of the submitted application (simulated officer view only)
    lang = 'en';
    toasts = [];
    readNotifs = {};
    sheetOpen = false;
    checklist = null;       // { blocking }
    impact = null;          // { vm, patch, imp }
    guidelinesFocus = null;
    payModal = false;
    payStatus = false;
    lrOpen = null;          // linked request shown in the side panel: 'na' | 'ntr'
    tourOpen = false;       // guided tour (controlled open)
    tourLabels = TOUR_LABELS;
    scrolled = false;
    scrollPct = 0;
    showTop = false;
    _afterGo = null;
    _toastSeq = 0;
    realUser = null;        // signed-in applicant
    requests = null;        // real mode: the applicant's requests for the home list (null = sample data)
    noRequest = false;      // real mode, no request yet: home offers to start one
    creating = false;
    realChecked = false;    // the signed-in check has answered (avoids a flash of sample data)
    _recs = {};             // request id → record as Salesforce last returned it
    _journeyKey = null;     // journey loaded from Salesforce: a request's journeyVersion, or live
    _base = {};             // request id → answers as Salesforce last returned them (saves send only what differs)
    _sent = {};             // request id → state, correction draft and status last sent (unchanged → no save)
    _saveTimer = null;
    _chatTimers = [];
    _saving = null;         // promise of the save in flight (saves run one after another)
    _poll = null;

    /* ================================================================ */
    /* Lifecycle                                                         */
    /* ================================================================ */
    connectedCallback() {
        const asked = this.urlParam('scenario');
        store.init(SCENARIOS[this.defaultScenario] ? this.defaultScenario : 'draft', SCENARIOS[asked] ? asked : null);
        this.lang = store.getPref('lang', 'en');
        this.readNotifs = store.getPref('readNotifs', {});
        const v = this.urlParam('view');
        this.view = VIEWS.indexOf(v) > -1 ? v : 'home';
        this.refreshApp();
        if (this.view === 'application') this.openJourney(false);
        if (this.view === 'officer') this.openOfficer();

        loadStyle(this, ONBOARDING_ASSETS + '/css/portal.css')
            .catch(() => { this.toast('Styles could not be loaded', 'Check that the onboardingAssets static resource is deployed with Public cache control.', 'error'); })
            .finally(() => { this.ready = true; });
        store.onChange(() => this.scheduleSave());

        this._onScroll = () => this.handleScroll();
        this._onResize = () => this.fitWidth();
        window.addEventListener('resize', this._onResize, { passive: true });
        this._onUnload = (e) => {
            const unsaved = this.j && this.j.S.dirty && !this.j.S.readOnly && !this.j.S.submitted;
            if (unsaved || this._saveTimer || this._saving) { e.preventDefault(); e.returnValue = ''; }
        };
        window.addEventListener('scroll', this._onScroll, { passive: true });
        window.addEventListener('beforeunload', this._onUnload);

        // POC: show the signed-in applicant's real draft (saved by the form's agent or the Entity Concierge) and
        // pick up the agent's changes. Platform events are not available to portal users, so poll while visible.
        this.loadReal();
        this._onChat = (e) => this.chatActivity(e);
        CHAT_EVENTS.forEach((n) => window.addEventListener(n, this._onChat));
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        this._poll = setInterval(() => { if (document.visibilityState === 'visible') this.pollReal(); }, 5000);
    }
    disconnectedCallback() {
        window.removeEventListener('scroll', this._onScroll);
        window.removeEventListener('resize', this._onResize);
        window.removeEventListener('beforeunload', this._onUnload);
        if (this._poll) { clearInterval(this._poll); this._poll = null; }
        store.onChange(null);
        this.flushSaves();
        CHAT_EVENTS.forEach((n) => window.removeEventListener(n, this._onChat));
        this._chatTimers.forEach((t) => clearTimeout(t));
        this._chatTimers = [];
        if (this._ro) { this._ro.disconnect(); this._ro = null; }
    }
    renderedCallback() {
        if (!this._fitted) {
            this._fitted = true;
            this.fitWidth();
            // Windows (and macOS with "always show scroll bars") takes the scrollbar out of the page width. It appears or
            // disappears when the content grows or shrinks - no resize event - so watch the page's usable width directly.
            if (typeof ResizeObserver !== 'undefined' && !this._ro) {
                this._ro = new ResizeObserver(() => this.fitWidth());
                this._ro.observe(document.documentElement);
            }
            // the site's theme can still shift its layout just after load - measure once more
            // eslint-disable-next-line @lwc/lwc/no-async-operation
            setTimeout(() => this.fitWidth(), 400);
        }
        if (!this._afterGo) return;
        const opts = this._afterGo;
        this._afterGo = null;
        const step = this.refs.step;
        if (step && opts.animate) { step.classList.remove('sr-step-enter'); void step.offsetWidth; step.classList.add('sr-step-enter'); }
        if (opts.errors) { focusKey('sr-error-summary'); return; }
        if (opts.top) { try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (e) { /* ignore */ } return; }
        const layout = this.refs.layout;
        if (layout && opts.scroll) layout.scrollIntoView({ behavior: 'smooth', block: 'start' });
        if (opts.focusTitle) focusKey('step-title', { block: 'nearest' });
        if (opts.focusTarget) focusKey(opts.focusTarget);
    }

    urlParam(name) {
        try {
            const m = new RegExp('[?&]' + name + '=([^&#]*)').exec(window.location.search);
            return m ? decodeURIComponent(m[1].replace(/\+/g, ' ')) : null;
        } catch (e) { return null; }
    }
    bump() { this.version++; }

    /* ================================================================ */
    /* Real requests (signed-in applicant)                               */
    /* ================================================================ */
    /** Guests and internal users get null and keep the sample data; an applicant gets their requests. */
    loadReal() {
        getMyRequests()
            .then((res) => {
                if (!res) return;
                const u = res.user || {}, f = u.firstName || '', l = u.lastName || '';
                this.realUser = { firstName: f || l, fullName: (f + ' ' + l).trim(), initials: ((f[0] || '') + (l[0] || '')).toUpperCase(), email: u.email || '', role: 'Applicant' };
                useRealToday(true);
                const list = openOnly(res.requests);
                this.applyList(list);
                // one application at a time: Salesforce sends the newest one that is not cancelled
                const pick = list[0];
                // the journey comes from Salesforce (custom metadata): the one the request was submitted with, else the current one
                return this.ensureJourney(pick).then(() => {
                    if (pick) this.openRecord(pick);
                    else this.showEmpty();
                });
            })
            .catch(() => { /* guest, internal user or no access - keep the sample data */ })
            .finally(() => { this.realChecked = true; this.bump(); });
    }
    /**
     * Loads the journey a request uses - the one it was submitted with (journeyVersion), else the current one from
     * custom metadata - once per version. Without Salesforce data the built-in copy stays in use.
     */
    ensureJourney(rec) {
        const key = rec && rec.journeyVersion ? rec.journeyVersion : 'live';
        if (this._journeyKey === key) return Promise.resolve(false);
        return getJourney({ requestId: rec ? rec.id : null })
            .then((json) => {
                this._journeyKey = key;
                const changed = !!json && applyJourney(json);
                if (changed && this.j) { this.j = null; this.oj = null; } // built with the previous journey
                return changed;
            })
            .catch(() => false); // keep the journey in use
    }
    /** The home list. Keeps every record for switching. */
    applyList(list) {
        list.forEach((r) => { if (!this._recs[r.id] || this._recs[r.id].version !== r.version) this._recs[r.id] = r; });
        this.requests = list.map((r) => {
            const data = parse(r.dataJson, {}), st = parse(r.stateJson, {});
            return { id: r.id, srNo: r.srNo, status: r.status, title: data.name1En || data.branchName || (st.app && st.app.applicant) || 'New application' };
        });
    }
    /** Show one request: it becomes the store's application. */
    openRecord(rec, view) {
        this.j = null; this.oj = null; this.lrOpen = null; // they belong to the request shown before
        store.useRecord(rec);
        this._recs[rec.id] = rec;
        this._base[rec.id] = parse(rec.dataJson, {});
        this._sent[rec.id] = this.sentKey(store.snapshot());
        this.noRequest = false;
        try { window.sessionStorage.setItem(ACTIVE_KEY, rec.id); } catch (e) { /* storage blocked */ }
        // tell Salesforce which application is on screen: the Entity Concierge saves to this one
        markOpened({ requestId: rec.id }).catch(() => { /* not critical: the agent falls back to the newest draft */ });
        this.readNotifs = store.getPref('readNotifs', {});
        this.navigate(view || (VIEWS.indexOf(this.view) > -1 ? this.view : 'home'));
    }
    showEmpty() { this.noRequest = true; this.navigate('home'); }
    get isReal() { void this.version; return store.isReal(); }

    sentKey(snap) { return JSON.stringify({ state: snap.state, corr: snap.corrDraft, status: snap.status }); }
    /** After every store change: save the shown request shortly after (changes made together go together). */
    scheduleSave() {
        if (!store.isReal()) return;
        if (this._saveTimer) clearTimeout(this._saveTimer);
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        this._saveTimer = setTimeout(() => { this._saveTimer = null; this.queueSave(); }, SAVE_DELAY);
    }
    /** Save now (before switching requests): resolves once every save has finished. */
    flushSaves() {
        if (this._saveTimer) { clearTimeout(this._saveTimer); this._saveTimer = null; this.queueSave(); }
        return this._saving || Promise.resolve();
    }
    queueSave() {
        const snap = store.isReal() ? store.snapshot() : null; // taken now: the request shown when the change was made
        if (!snap || !snap.sfId) return;
        const run = () => this.sendSave(snap);
        const mine = (this._saving || Promise.resolve()).then(run, run);
        this._saving = mine;
        mine.finally(() => { if (this._saving === mine) this._saving = null; });
    }
    sendSave(snap) {
        const id = snap.sfId, base = this._base[id] || {}, local = snap.data || {}, changes = {};
        Object.keys(Object.assign({}, base, local)).forEach((k) => { if (!sameValue(local[k], base[k])) changes[k] = blank(local[k]) ? null : local[k]; });
        const key = this.sentKey(snap);
        if (!Object.keys(changes).length && key === this._sent[id]) return null; // nothing new (e.g. a preference)
        return saveRequest({
            requestId: id,
            changesJson: JSON.stringify(changes),
            stateJson: JSON.stringify(snap.state),
            corrDraftJson: snap.corrDraft ? JSON.stringify(snap.corrDraft) : '',
            status: snap.status
        })
            .then((res) => {
                const rec = res.request, server = parse(rec.dataJson, {});
                if (res.stale) { this.authorityUpdated(rec); return; } // the Authority decided meanwhile: nothing was saved
                this._recs[id] = rec;
                this.takeStoredHistory(id, rec);
                this._base[id] = server;
                this._sent[id] = key;
                // where Salesforce differs from what was sent, the agent changed the answer meanwhile: take it
                const take = Object.keys(Object.assign({}, local, server)).filter((k) => !sameValue(server[k], local[k]) && !(k in changes));
                if (take.length) this.mergeAnswers(id, server, take);
                this.updateListEntry(rec, server);
                if (res.success === false) this.refused(id, rec, res.message);
            })
            .catch((e) => {
                const msg = (e && e.body && e.body.message) || 'Your changes are kept in this browser and sent with the next save.';
                this.toast('Not saved to Salesforce', msg, 'error');
            });
    }
    /** The timeline is stored as records (Application_History__c): take Salesforce's entries, which carry their record
        id, and keep any entry added here after the save was sent. So an entry is sent once, not with every save. */
    takeStoredHistory(id, rec) {
        if (!store.isReal() || store.getApp().sfId !== id) return;
        const server = (parse(rec.stateJson, {}).app || {}).history;
        if (!Array.isArray(server)) return;
        const keyOf = (e) => [e.at, e.who, e.title, e.text].join('|'), known = new Set(server.map(keyOf));
        const pending = (store.getApp().history || []).filter((e) => !e.sfId && !known.has(keyOf(e)));
        store.mergeApp({ history: server.concat(pending) });
        this.refreshApp();
    }
    /** The Authority returned or approved the application in Salesforce: reload it, so the applicant sees the decision. */
    authorityUpdated(rec) {
        if (!store.isReal() || store.getApp().sfId !== rec.id) { this._recs[rec.id] = rec; return; }
        if (this._saveTimer) { clearTimeout(this._saveTimer); this._saveTimer = null; } // the old state must not be sent
        this.openRecord(rec, 'home');
        this.toast('Your application was updated', 'The Authority has ' + (rec.status === 'Returned for correction' ? 'sent items back for correction.' : 'updated it: ' + rec.status + '.'), 'info');
    }
    /** Salesforce kept part of a save as stored (e.g. a status only an officer may set): show the stored values. */
    refused(id, rec, message) {
        this.toast('Some changes were not saved', message || 'Salesforce kept the stored values.', 'warning');
        if (!store.isReal() || store.getApp().sfId !== id) return;
        const st = parse(rec.stateJson, {}), na = st.app && st.app.nameApproval, app = store.getApp(), patch = {};
        if (app.status !== rec.status) patch.status = rec.status;
        if (na && app.nameApproval && app.nameApproval.status !== na.status) patch.nameApproval = Object.assign({}, app.nameApproval, { status: na.status });
        if (Object.keys(patch).length) {
            store.saveApp(patch);
            this.refreshApp();
        }
    }
    updateListEntry(rec, data) {
        if (!this.requests) return;
        this.requests = this.requests.map((r) => (r.id !== rec.id ? r : Object.assign({}, r, { status: rec.status, title: data.name1En || data.branchName || r.title })));
    }
    /** Put Salesforce's answers into the saved draft and the open form (without saving them back). */
    mergeAnswers(id, server, keys) {
        if (!store.isReal() || store.getApp().sfId !== id) return;
        const values = {}, removed = [];
        keys.forEach((k) => { if (blank(server[k])) removed.push(k); else values[k] = server[k]; });
        store.mergeData(values, removed);
        const app = store.getApp(), merged = (store.getDraft(app.id) || {}).data || {}; // in the form's shape (e.g. mobile split)
        const all = keys.indexOf('contactMobile') > -1 ? keys.concat(['contactDial']) : keys;
        [this.j, this.oj].forEach((j) => {
            if (j && j.S.draftKey === app.id) j.takeAnswers(merged, all);
        });
        this.refreshApp();
        this.bump();
    }
    /** Every few seconds: new requests (the agent can create one) and answers the agent saved on the shown one. */
    pollReal() {
        if (!store.isReal() && !this.noRequest) return;
        if (this._saveTimer || this._saving) return; // a save returns the latest answers itself
        getMyRequests()
            .then((res) => {
                if (!res || this._saveTimer || this._saving) return;
                const list = openOnly(res.requests);
                if (this.noRequest) {
                    this.applyList(list);
                    if (list.length) {
                        const first = list[0];
                        this.ensureJourney(first).then(() => {
                            this.openRecord(first, 'home');
                            this.toast('Application ' + first.srNo + ' is ready', 'The assistant started it for you.', 'success');
                        });
                    }
                    return;
                }
                const id = store.getApp().sfId, rec = list.filter((r) => r.id === id)[0], known = this._recs[id];
                this.applyList(list);
                // the shown application was cancelled in Salesforce: show the open one, or the start screen
                if (!rec) {
                    if (list.length) {
                        const next = list[0];
                        this.leaveRequest().then(() => {
                            this.openRecord(this._recs[next.id] || next, 'home');
                            this.toast('Application ' + next.srNo + ' is shown', 'Your previous application is no longer open.', 'info');
                        });
                    } else {
                        this.showEmpty();
                    }
                    return;
                }
                // the Authority returned or approved it in Salesforce: show the new state (nothing can be typed meanwhile)
                if (rec && authorityRevOf(rec) > (store.getApp().authorityRev || 0)) { this.authorityUpdated(rec); return; }
                if (!rec || !known || rec.version === known.version) { this.bump(); return; }
                this._recs[id] = rec;
                const server = parse(rec.dataJson, {}), base = this._base[id] || {};
                const j = this.j && this.j.S.draftKey === store.getApp().id ? this.j : null;
                const local = j ? j.S.data : (store.getDraft(store.getApp().id) || {}).data || {};
                // answers changed in Salesforce and not changed here since: take them; the rest is sent with the next save
                const take = Object.keys(Object.assign({}, base, server)).filter((k) => !sameValue(server[k], base[k]) && sameValue(local[k], base[k]));
                this._base[id] = server;
                if (take.length) {
                    this.mergeAnswers(id, server, take);
                    this.toast('Application updated', 'New answers saved by the assistant are now in your form.', 'success');
                }
            })
            .catch(() => { /* offline or signed out - try again on the next tick */ });
    }
    /** Before another request is shown: keep what was typed in the open form (it is saved with this request). */
    leaveRequest() {
        const j = this.j;
        if (j && j.S.dirty && !j.S.readOnly && !j.S.submitted) j.saveDraft(true);
        this.j = null; this.oj = null;
        return this.flushSaves();
    }
    /** The chat moved on (usually the agent replied): read Salesforce now and shortly after. */
    chatActivity(e) {
        if (!store.isReal() && !this.noRequest) return; // sample data: nothing to refresh
        let role = '';
        try {
            const entry = e && e.detail && e.detail.conversationEntry;
            role = String((entry && entry.sender && entry.sender.role) || '').toLowerCase();
        } catch (x) { role = ''; }
        if (role === 'enduser') return; // the applicant's own message: the agent's reply follows
        this._chatTimers.forEach((t) => clearTimeout(t)); // several messages in a row: one refresh burst
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        this._chatTimers = CHAT_REFRESH.map((ms) => setTimeout(() => this.pollReal(), ms));
    }
    /** Home: show another request */
    selectRequest(id) {
        const rec = this._recs[id];
        if (!rec || (store.isReal() && store.getApp().sfId === id)) return undefined;
        return this.leaveRequest().then(() => this.openRecord(this._recs[id] || rec, 'home'));
    }
    /** Start screen: start a new application (a Draft Service_Request__c) and open it. One application at a time:
        only when the applicant has none open (Salesforce refuses otherwise). */
    newRequest() {
        if (this.creating) return undefined;
        if (store.isReal() && !this.noRequest) { this.toast('You already have an application', 'Only one application can be open at a time.', 'warning'); return undefined; }
        this.creating = true;
        return this.leaveRequest()
            .then(() => createRequest())
            .then((rec) => this.ensureJourney(rec).then(() => rec))
            .then((rec) => {
                this.applyList([rec]);
                this.openRecord(rec, 'application');
                this.toast('Request ' + rec.srNo + ' created', 'Answer the set-up questions to begin. Your answers are saved to your account.');
            })
            .catch((e) => this.toast('The application could not be started', (e && e.body && e.body.message) || '', 'error'))
            .finally(() => { this.creating = false; });
    }

    refreshApp() { this.app = store.getApp(); }
    openJourney(viewFull) {
        this.j = new Journey(store, { viewFull, notify: () => this.bump(), toast: (t, m, k) => this.toast(t, m, k) });
        this.sheetOpen = false;
        this.bump();
    }

    /* ================================================================ */
    /* Shell getters                                                     */
    /* ================================================================ */
    /* Full width inside the site: the Aura theme puts page content in a padded, centred column.
       The portal measures where that column starts and stretches to the window's width
       (clientWidth excludes the scrollbar, so no horizontal scroll). */
    fitWidth() {
        if (this.keepThemeMargins) { this.bleedStyle = ''; return; }
        try {
            const host = this.template.host, vw = document.documentElement.clientWidth;
            if (!host || !vw) return;
            const left = host.getBoundingClientRect().left;
            const style = 'width:' + vw + 'px;margin-left:' + -left + 'px';
            if (style !== this.bleedStyle) this.bleedStyle = style;
        } catch (e) { /* measurement not available - keep the theme column */ }
    }

    get appClass() { return 'onb-app onb' + (this.scrolled ? ' fm-scrolled' : '') + (this.ready && this.realChecked ? '' : ' is-loading'); }
    get dir() { return this.lang === 'ar' ? 'rtl' : 'ltr'; }
    get showHeader() { return !this.hideHeader; }
    get showScenario() { void this.version; return !this.hideScenarioSwitcher && !store.isReal() && !this.noRequest; } // scenarios replace the data
    get showActAs() { void this.version; return !this.hideScenarioSwitcher && !this.noRequest && !store.isReal(); } // simulated officer: sample data only - real requests are reviewed in Salesforce
    get headerAppId() { return this.noRequest ? '' : this.app.srNo; }
    get user() { return this.realUser || USER; }
    get scenario() { return store.scenario(); }
    /* request events (name approval, Document Notarization) first, newest on top */
    get notifications() { void this.version; return (this.app.notices || []).slice().reverse().concat(store.isReal() ? [] : NOTIFICATIONS).map((n) => ({ ...n, read: !!this.readNotifs[n.id] })); }
    /* request bar under the title: sub-requests raised from this application */
    get linked() { void this.version; return this.j ? this.j.linkedVm() : null; }
    get requestPanel() { void this.version; return this.lrOpen && this.j ? this.j.requestPanelVm(this.lrOpen) : null; }
    get progressStyle() { return '--fm-scroll:' + this.scrollPct.toFixed(4); }
    get topCls() { return 'fm-top' + (this.showTop ? ' is-on' : ''); }
    get isHome() { return this.view === 'home' && !this.noRequest; }
    get isEmpty() { return this.noRequest; }
    get welcomeTitle() { return 'Welcome, ' + (this.user.firstName || ''); }
    handleNewRequest() { this.newRequest(); }
    get isService() { return this.view === 'service'; }
    get isPayment() { return this.view === 'payment'; }
    get isOfficer() { return this.view === 'officer'; }
    get actingAs() { return this.isOfficer ? 'officer' : 'applicant'; }
    get officerDefinition() { void this.version; return this.oj ? this.oj.S.origDef : null; }
    get officerData() { void this.version; return this.oj ? this.oj.S.data : {}; }
    get isApplication() { return this.view === 'application' && !!this.j; }

    /* ---------- In-app guidance: content and targets are passed to the generic c-guided-tour ---------- */
    /** The tour makes sense while the applicant is filling in or correcting the application */
    get tourAvailable() { void this.version; return this.isApplication && !this.j.S.readOnly && !this.j.S.submitted && !this.j.S.s2; }
    get tour() { void this.version; return this.j && this.j.S.corr ? GUIDED_TOURS.corrections : GUIDED_TOURS.application; }
    /** Shown once by itself (remembered in the browser); replay any time from Help */
    get tourAuto() { return this.tourAvailable; }
    /** Targets the tour cannot reach with a selector (inside a child component's shadow DOM) */
    resolveTourTarget = (step) => {
        const t = step && step.target;
        if (t && t.key === 'help' && this.refs.header) return this.refs.header.guideTarget('help');
        return null;
    };
    startTour() {
        const st = this.app.status;
        if ((st !== 'Draft' && RETURNED_STATUSES.indexOf(st) < 0) || st === STAGE2_OPEN) {
            this.toast('Guided tour', 'The tour is available while you complete or correct your application.', 'info');
            return;
        }
        if (!this.tourAvailable) this.navigate('application');
        this.tourOpen = true;
    }
    handleTourClose(e) {
        this.tourOpen = false;
        const d = e.detail || {};
        if (d.reason === 'skipped' || d.reason === 'dismissed') this.toast('Tour closed', 'Replay it any time from Help → Take a guided tour.', 'info');
    }
    get homeData() { void this.version; const d = store.getDraft(this.app.id); return (d && d.data) || {}; }
    get hasCorrDraft() { void this.version; return !!store.getDraft(this.app.id + '-corr'); }
    get hasS2Draft() { void this.version; return !!store.getDraft(this.app.id + '-s2'); }

    /* ================================================================ */
    /* Application view getters                                          */
    /* ================================================================ */
    get S() { void this.version; return this.j ? this.j.S : {}; }
    get submitted() { return !!this.S.submitted; }
    get stepper() { void this.version; return stepperVm(this.j); }
    get corrSummary() { const s = this.stepper; return s && s.corrSummary ? s.corrSummary : null; }
    get layoutCls() { return 'sr-layout' + (this.S.corr ? ' sr-layout--corr' : ''); }
    get stepperCls() { return 'stepper' + (this.sheetOpen ? ' is-sheet-open' : ''); }
    get stepHeader() { void this.version; return stepHeaderVm(this.j); }
    get actions() { void this.version; return actionsVm(this.j); }
    get step() { void this.version; return this.j.step(); }
    /* A fresh shallow copy each render: @api props re-render a child only when their identity changes,
       and the Journey mutates its data object in place. Children never mutate what they receive. */
    get values() { void this.version; return { ...this.j.S.data }; }
    get readOnly() { void this.version; return !!this.j && this.j.isLocked(this.S.current); }
    get editableShares() { return !this.readOnly; }
    get showErrorsNow() { return !!this.S.showErrors[this.S.current]; }
    get stepType() { return this.step.type; }
    get isDrivers() { return this.stepType === 'drivers'; }
    get isForm() { return this.stepType === 'form'; }
    get isOfficers() { return this.stepType === 'officers'; }
    get isShares() { return this.stepType === 'share-capital'; }
    get isUbo() { return this.stepType === 'ubo'; }
    get isDocuments() { return this.stepType === 'documents'; }
    get isReview() { return this.stepType === 'review'; }
    get isPaymentStep() { return this.stepType === 'payment'; }
    get isDocGen() { return this.stepType === 'doc-generation'; }
    get docGenVm() { void this.version; return this.j.docGenVm(); }
    /* Name approval panel under the proposed names (draft only; null otherwise) */
    get nameApprovalVm() { void this.version; return this.j.nameApprovalVm(); }
    get isResubmit() { return this.stepType === 'resubmit'; }
    get isStage2Submit() { return this.stepType === 'stage2-submit'; }
    /* a returned record (one officer / shareholder / UBO) - its own cards, the section below read-only */
    get recordCorr() { void this.version; return this.j.recordCorrVm(); }
    get isRecordCorr() { return !!(this.step && this.step.recordCorr); }
    get stage2Vm() {
        void this.version;
        const j = this.j, d = this.values, a = j.nameApproval(), rows = [];
        j.steps().forEach((st, i) => {
            if (st.type === 'stage2-submit') return;
            const ok = j.isValid(i), up = d.uploads || {};
            let count = '';
            if (st.type === 'doc-generation') { const g = d.docGen; count = g ? g.docs.filter((x) => (up[x.key] || []).length).length + ' of ' + g.docs.length + ' notarised copies uploaded' : 'Not generated yet'; }
            else { const req = (st.uploads || []).filter((u) => u.required); count = req.filter((u) => (up[u.key] || []).length).length + ' of ' + req.length + ' required documents uploaded'; }
            rows.push({ key: st.key, index: i, title: j.numLabel(i) + ' · ' + st.title, count, ok, cls: 'corr-sum' + (ok ? ' is-done' : ''), icon: ok ? 'check' : 'alert' });
        });
        return { rows, company: j.companyName(), approved: a && a.approved ? a.approved.en : '', declaration: !!d.s2Declaration, declarationText: INFO.s2Declaration,
            declarationError: !!(this.S.showErrors[this.S.current] && !d.s2Declaration), ready: rows.every((r) => r.ok) };
    }
    get s2DeclField() { return { name: 's2Declaration', label: 'Document declaration', type: 'checkbox', required: true, span: 2, text: INFO.s2Declaration }; }
    get s2DeclError() { return this.stage2Vm.declarationError ? 'Confirm the declaration to submit Stage 2.' : ''; }
    gotoS2Row(e) { this.goTo(parseInt(e.currentTarget.dataset.index, 10)); }
    get driversVm() { void this.version; return driversVm(this.j); }
    get formErrors() {
        void this.version;
        const v = this.showErrorsNow ? this.j.validateStep(this.S.current).fields : {};
        return Object.assign({}, v, this.S.fieldErrors || {});
    }
    get ncRows() {
        void this.version;
        const out = {};
        this.j.ncFields(this.step).forEach((f) => { out[f.name] = this.j.ncRowVm(f); });
        // read-only summaries need the badge of fields defined on the original step
        if (this.readOnly) this.j.ncFields(this.j.origStep(this.step.key) || {}).forEach((f) => { out[f.name] = this.j.ncRowVm(f); });
        return out;
    }
    get roleRules() { return this.j.roleRules(this.step); }
    get companyName() { return this.j.companyName(); }
    get officersLite() { return (this.values.officers || []).map((o) => ({ name: o.name, roles: o.roles, nationality: o.nationality, passport: o.passport, email: o.email })); }
    get sharesIndex() { return this.j.indexOfType('share-capital'); }
    get sharesTitle() { return this.j.step(this.sharesIndex).title; }
    // documents are a Stage 2 request: the generated templates are offered when the Authority asks for them
    // (documents generated on the Document Generation step are not offered again here)
    /** Every supporting document the applicant may upload now, on all documents steps (bulk upload) */
    get documentSlots() {
        void this.version;
        return this.j.S.def.steps.filter((st) => st.type === 'documents').flatMap((st) => (st.uploads || []).map((u) => ({ key: u.key, label: u.label, step: st.title })));
    }
    get generatedDocs() { void this.version; return this.step.key !== 'documents' || this.readOnly || this.values.docGen ? [] : this.j.generatedDocs(); }
    get generatedCount() { void this.version; return this.j.generatedDocs().length; }
    get reviewBlocks() { void this.version; return reviewBlocks(this.j); }
    get tally() { void this.version; return this.j.tally(); }
    get readinessRows() { void this.version; return this.j.readinessVm(); }
    get shareSummary() { void this.version; return this.j.shareSummaryVm(); }
    get uboSummary() { void this.version; return this.j.uboSummaryVm(); }
    get fees() { void this.version; return this.j.fees(); }
    get paymentError() { return this.formErrors.paymentMethod || ''; }
    get resubmitVm() { void this.version; return this.j.resubmitVm(); }
    get paidByCard() { return this.values.paymentMethod === 'Online Payment'; }
    get confirmationFees() { return this.S.corr || this.S.s2 ? null : this.fees; }
    get confirmationCompany() { return this.j.companyName() || this.app.applicant || ''; }
    get confirmationStage2() { return !!this.S.stage2Done; }

    /* Page header for the application view */
    get appHeader() {
        void this.version;
        const S = this.S, req = S.req, buttons = [];
        if (S.readOnly) {
            buttons.push({ key: 'home', label: 'Back to my application', cls: 'btn btn-secondary', act: 'nav', view: 'home', icon: 'arrow-left' });
            if (RETURNED_STATUSES.indexOf(req.status) > -1) buttons.push({ key: 'corr', label: 'Go to corrections', cls: 'btn btn-primary', act: 'corrections', icon: 'flag' });
            if (req.status === STAGE2_OPEN) buttons.push({ key: 's2', label: 'Go to Stage 2 documents', cls: 'btn btn-primary', act: 'corrections', icon: 'upload' });
            if (req.payment && req.status === 'Returned for payment') buttons.push({ key: 'pay', label: 'Review & pay ' + money(invoiceTotal(req.payment).total), cls: 'btn btn-primary', act: 'pay', icon: 'credit-card' });
            if (req.payment && req.status === 'Payment under verification') buttons.push({ key: 'ps', label: 'View payment', cls: 'btn btn-secondary', act: 'paystatus', icon: 'receipt' });
        } else {
            if (S.s2) buttons.push({ key: 'full', label: 'View Stage 1 application', cls: 'btn btn-ghost', act: 'view-full', icon: 'eye' });
            else buttons.push({ key: 'svc', label: 'Service details', cls: 'btn btn-ghost', act: 'nav', view: 'service', icon: 'book-open' });
            buttons.push({ key: 'se', label: 'Save & exit', cls: 'btn btn-secondary', act: 'save-exit', icon: 'save' });
        }
        const stg = this.j.stageInfo();
        return {
            title: S.corr ? 'Correct your application · ' + stg.short : S.s2 ? stg.label : S.readOnly ? S.def.title : S.def.title + ' · Stage 1',
            crumbs: [{ label: 'My application', view: 'home' }, { label: S.corr ? 'Corrections · ' + stg.short : S.s2 ? 'Stage 2 documents' : S.readOnly ? 'Submitted application' : 'Stage 1 application' }],
            corr: !!S.corr, returnedBy: S.corr ? 'Returned by the ' + S.corr.officer + ' on ' + fmtDate(S.corr.returnedOn) + ' · please resubmit by ' : '',
            dueBy: S.corr ? fmtDate(S.corr.dueBy) : '', buttons
        };
    }

    /* ================================================================ */
    /* Modals                                                            */
    /* ================================================================ */
    get checklistOpen() { return !!this.checklist && !!this.j; }
    get checklistTitle() { return this.checklist && this.checklist.blocking ? 'Complete all steps to submit' : 'Application checklist'; }
    get checklistSubtitle() {
        const t = this.tally;
        return this.checklist && this.checklist.blocking ? t.open.length + ' step' + (t.open.length === 1 ? ' is' : 's are') + ' still open. Submission unlocks when every step is completed.'
            : t.complete + ' of ' + this.j.steps().length + ' steps completed';
    }
    get checklistActions() {
        const t = this.tally;
        return t.open.length && this.j.canGo(t.open[0]) ? [{ key: 'close', label: 'Close', close: true }, { key: 'first', label: 'Go to first open step', variant: 'primary' }] : [{ key: 'close', label: 'Close', close: true }];
    }
    get impactActions() { return [{ key: 'keep', label: 'Keep my current answer', close: true }, { key: 'apply', label: 'Apply change', variant: 'primary' }]; }
    get guidelinesOpen() { return this.guidelinesFocus !== null; }
    get guidelinesTitle() { return SERVICE.name + ' guidelines'; }
    get guidelinesNote() { return GUIDELINES_NOTE; }
    get guidelineGroups() {
        const f = this.guidelinesFocus || 'names';
        return GUIDELINES.slice().sort((a, b) => (b.key === f) - (a.key === f)).map((g) => ({ key: g.key, title: g.title, icon: g.icon, items: g.items.map((x, i) => ({ key: g.key + i, text: x })) }));
    }

    /* ================================================================ */
    /* Toasts                                                            */
    /* ================================================================ */
    toast(title, message, kind) {
        const id = 't' + ++this._toastSeq;
        this.toasts = this.toasts.concat([{ id, title, message: message || '', kind: kind || 'success' }]);
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        setTimeout(() => this.dismiss(id), 4500);
    }
    dismiss(id) {
        this.toasts = this.toasts.map((t) => (t.id === id ? { ...t, leaving: true } : t));
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        setTimeout(() => { this.toasts = this.toasts.filter((t) => t.id !== id); }, 220);
    }
    handleToast(e) { e.stopPropagation(); const d = e.detail; this.toast(d.title, d.message, d.kind); }
    handleDismiss(e) { this.dismiss(e.detail.id); }

    /* ================================================================ */
    /* Scroll chrome (fluid-motion.js): header state, progress line, back to top */
    /* ================================================================ */
    handleScroll() {
        if (this._ticking) return;
        this._ticking = true;
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        requestAnimationFrame(() => {
            const y = window.scrollY, max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
            this.scrolled = y > 8;
            this.scrollPct = Math.min(1, y / max);
            this.showTop = y > window.innerHeight * 0.8;
            this._ticking = false;
        });
    }
    backToTop() { try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (e) { /* ignore */ } if (this.refs.main) this.refs.main.focus({ preventScroll: true }); }

    /* ================================================================ */
    /* Navigation                                                        */
    /* ================================================================ */
    navigate(view) {
        if (this.noRequest && view !== 'service') view = 'home'; // nothing to open yet
        if (this.j && this.j.S.dirty && !this.j.S.readOnly && !this.j.S.submitted && view !== 'application') this.j.saveDraft(true);
        this.refreshApp();
        this.view = view;
        this.sheetOpen = false;
        if (view === 'application') this.openJourney(false);
        else { this.j = null; this.lrOpen = null; }
        if (view === 'officer') this.openOfficer(); else this.oj = null;
        this._afterGo = { top: true };
        this.bump();
    }
    /** The submitted application as the Authority sees it: the full journey, read-only (never the applicant's correction draft) */
    openOfficer() { this.oj = new Journey(store, { viewFull: true }); }
    /** The simulated officer returns the application: the applicant's correction journey opens exactly these items */
    officerReturn(correction) {
        const n = correction.items.length, stage = correction.stage || 1;
        store.saveDraft(this.app.id + '-corr', null); // a new request replaces any correction in progress
        const log = openRound(this.app, correction, stage === 2 ? 'documents' : 'correction'), round = log[log.length - 1];
        store.saveApp({ status: 'Returned for correction', correction, corrections: log, updatedOn: todayIso() });
        store.log({ who: 'Authority', icon: 'flag', title: 'Stage ' + stage + ' returned for correction · ' + round.label, text: n + ' item' + (n > 1 ? 's' : '') + ' to correct by ' + fmtDate(correction.dueBy) + '.', round: round.no, phase: 'returned' });
        store.setScenarioLabel(stage === 2 ? 'stage2Correction' : 'correction');
        this.toast('Returned for correction', n + ' item' + (n > 1 ? 's' : '') + ' sent to the applicant. You are now viewing the portal as the applicant.');
        return this.navigate('home');
    }
    /** Simulated officer approves Stage 1: one proposed name is approved and reserved, Stage 2 opens */
    officerApproveStage1(d) {
        const patch = { status: STAGE2_OPEN, stage: 2, correction: null, updatedOn: todayIso(), stage1: { approvedOn: todayIso(), by: d.team, checks: d.checks, comment: d.comment || '' } };
        if (d.name) {
            const until = new Date(todayIso() + 'T00:00:00Z'); until.setUTCDate(until.getUTCDate() + NAME_APPROVAL.reservationDays);
            patch.nameApproval = { status: 'Approved', approved: d.name, decidedOn: todayIso(), decidedBy: NAME_APPROVAL.authority, reservationNo: 'RSV-' + todayIso().slice(0, 4) + '-' + this.app.id, reservedUntil: until.toISOString().slice(0, 10) };
        }
        store.saveDraft(this.app.id + '-s2', null);
        store.saveApp(patch);
        if (d.name) store.log({ who: 'Authority', icon: 'check-circle', title: 'Name approved and reserved', text: d.name.en + ' · reserved until ' + fmtDate(patch.nameApproval.reservedUntil) });
        store.log({ who: 'Authority', icon: 'shield', title: 'Stage 1 approved', text: 'Officers, shareholders and beneficial owners verified · Stage 2 (documents) is open.' });
        store.setScenarioLabel('stage2');
        this.toast('Stage 1 approved', 'Stage 2 is now open for the applicant. You are now viewing the portal as the applicant.');
        return this.navigate('home');
    }
    /** Simulated officer approves Stage 2: the licence is issued */
    officerApproveStage2(d) {
        store.saveApp({ status: 'Licence issued', correction: null, updatedOn: todayIso(), stage2Approved: { approvedOn: todayIso(), by: d.team, checks: d.checks } });
        store.log({ who: 'Authority', icon: 'check-circle', title: 'Stage 2 approved', text: 'Documents verified.' });
        store.log({ who: 'Authority', icon: 'file-check', title: 'Licence issued', text: 'Licence ' + licenceNo(this.app) + ' issued.' });
        store.setScenarioLabel('approved');
        this.toast('Licence issued', 'You are now viewing the portal as the applicant.');
        return this.navigate('home');
    }
    goTo(i, opts) {
        if (!this.j.goTo(i)) return;
        this.sheetOpen = false;
        this._afterGo = { animate: true, scroll: true, focusTitle: !(opts && (opts.noFocus || opts.focusTarget)), focusTarget: opts && opts.focusTarget };
        this.bump();
    }

    /* ================================================================ */
    /* Child actions - single entry point for every child component      */
    /* ================================================================ */
    handleAction(e) {
        const d = e.detail || {}, j = this.j;
        e.stopPropagation();
        switch (d.act) {
            /* ---------- shell ---------- */
            case 'nav': return this.navigate(d.view);
            case 'tour': return this.startTour();
            case 'req-select': return this.selectRequest(d.id);
            case 'req-new': return this.newRequest();
            case 'scenario':
                if (store.isReal()) return undefined;
                store.setScenario(d.value);
                this.toast('Scenario: ' + SCENARIOS[d.value].label, 'Demonstration data reset to this application state.', 'info');
                return this.navigate(this.isOfficer ? 'officer' : 'home');
            /* ---------- simulated internal user (Authority officer) ---------- */
            case 'act-as': return this.navigate(d.value === 'officer' ? 'officer' : 'home');
            case 'officer-under-review':
                if (store.isReal()) { // a real request: move it on, keep its data
                    store.log({ who: 'Authority', icon: 'eye', title: 'Review started', text: 'Assigned to the Registration team.' });
                    store.saveApp({ status: 'Under review', correction: null, updatedOn: todayIso() });
                    this.toast('Application under review', 'Choose what to send back to the applicant.', 'info');
                    return this.navigate('officer');
                }
                store.setScenario('review');
                this.toast('Application under review', 'Choose what to send back to the applicant.', 'info');
                return this.navigate('officer');
            case 'officer-payment-received': {
                const app = store.getApp(), p = app.payment || {};
                store.log({ who: 'Authority', icon: 'receipt', title: 'Additional fee received · Stage 1', text: (p.invoice ? 'Invoice ' + p.invoice + ' paid' : 'Payment received') + ' · the Stage 1 review continues.' });
                store.setScenarioLabel('review');
                store.saveApp({ status: 'Under review', stage: app.stage || 1, payment: Object.assign({}, p, { paidOn: todayIso() }), updatedOn: todayIso() });
                this.toast('Payment received', 'The Stage 1 review continues - approve Stage 1 or return items.', 'info');
                return this.navigate('officer');
            }
            case 'officer-return': return this.officerReturn(d.correction);
            case 'officer-approve-1': return this.officerApproveStage1(d);
            case 'officer-approve-2': return this.officerApproveStage2(d);
            case 'reset':
                if (store.isReal()) return undefined; // real requests are not demonstration data
                store.reset(SCENARIOS[this.defaultScenario] ? this.defaultScenario : 'draft');
                this.readNotifs = {};
                this.toast('Demonstration data reset');
                return this.navigate('home');
            case 'lang':
                this.lang = this.lang === 'ar' ? 'en' : 'ar';
                store.setPref('lang', this.lang);
                return this.toast(this.lang === 'ar' ? 'Right-to-left layout enabled' : 'English layout enabled', this.lang === 'ar' ? 'The layout is mirrored. Arabic copy would come from Custom Labels / Translation Workbench.' : '', 'info');
            case 'markread':
                this.readNotifs = NOTIFICATIONS.reduce((m, n) => Object.assign(m, { [n.id]: true }), {});
                return store.setPref('readNotifs', this.readNotifs);
            case 'readnotif':
                this.readNotifs = { ...this.readNotifs, [d.id]: true };
                return store.setPref('readNotifs', this.readNotifs);
            case 'ask': return this.refs.header ? this.refs.header.openTicket() : this.toast('Contact the Registration team', 'onboarding@example.com', 'info');
            case 'download':
                download(String(d.name).replace(/\W+/g, '_') + '.txt', d.name + '\n' + (this.homeData.name1En || this.app.applicant) + ' (demonstration placeholder)');
                return this.toast('Downloaded', d.name);

            /* ---------- additional payment ---------- */
            case 'pay':
                if (this.view === 'service') return this.navigate('payment');
                this.payModal = true;
                return undefined;
            case 'paystatus': this.payStatus = true; return undefined;
            /* ---------- linked requests: open from anywhere (stepper strip, action bar, notification) ---------- */
            case 'lr-view':
                if (!this.isApplication) this.navigate('application');
                this.lrOpen = d.key;
                return this.bump();
            case 'lr-close': this.lrOpen = null; return undefined;
            /* SR tile / number / notification → the step where that request lives */
            case 'lr-goto':
                if (!this.isApplication) this.navigate('application');
                return this.handleJourneyAction({ act: 'ntr-goto' }, this.j);
            case 'pay-card':
                store.log({ who: 'You', icon: 'credit-card', title: 'Additional payment made', text: money(d.amount) + ' by card · receipt ' + d.receipt + '.' });
                store.saveApp({ status: 'Under review', updatedOn: todayIso(), payment: Object.assign({}, this.app.payment, { paidOn: todayIso(), receipt: d.receipt }) });
                store.setScenarioLabel('review');
                this.refreshApp();
                if (j) this.openJourney(j.S.viewFull);
                return this.bump();
            case 'pay-transfer':
                store.log({ who: 'You', icon: 'bank', title: 'Bank transfer proof submitted', text: money(d.transfer.amount) + ' · ref ' + d.transfer.ref });
                store.saveApp({ status: 'Payment under verification', updatedOn: todayIso(), transfer: d.transfer });
                store.setScenarioLabel('verification');
                this.refreshApp();
                if (j) this.openJourney(j.S.viewFull);
                return this.bump();
            case 'pay-close':
                this.payModal = false; this.payStatus = false;
                this.refreshApp(); this._afterGo = { top: true };
                return this.bump();
            default:
        }
        if (!j) return undefined;
        return this.handleJourneyAction(d, j);
    }

    handleJourneyAction(d, j) {
        const S = j.S;
        switch (d.act) {
            /* ---------- navigation ---------- */
            case 'goto': this.checklist = null; return this.goTo(d.index);
            case 'corr-view': S.corrView = d.value === 'flagged' ? 'flagged' : 'all'; this.bump(); return undefined;
            case 'corr-summary': S.corrSummaryOpen = !!d.open; return undefined;
            case 'corr-goto':
                if (d.index === S.current) return focusKey(d.target);
                this.goTo(d.index, { focusTarget: d.target });
                return undefined;
            case 'edit-step': S.returnToReview = true; return this.goTo(d.index);
            case 'back': return this.goTo(S.corr ? j.adjacent(-1) : S.current - 1);
            case 'focus': return focusKey(d.target);
            case 'sheet': this.sheetOpen = true; return undefined;
            case 'checklist': this.checklist = { blocking: false }; return undefined;
            case 'view-full': this.openJourney(true); this._afterGo = { top: true }; return undefined;
            case 'corrections': this.openJourney(false); this._afterGo = { top: true }; return undefined;
            case 'done': return this.navigate('home');
            case 'next':
                if (S.nextBusy) return undefined;
                S.nextBusy = true; this.bump();
                return j.next().then((r) => {
                    S.nextBusy = false;
                    if (r.moved) this._afterGo = { animate: true, scroll: true, focusTitle: true };
                    else if (r.errors) this._afterGo = { errors: true };
                    this.bump();
                });
            case 'save': j.saveDraft(false); return this.bump();
            case 'save-exit':
                j.saveDraft(true);
                this.toast(S.corr ? 'Progress saved' : 'Draft saved');
                return this.navigate('home');
            case 'submit': {
                const r = j.submit();
                if (r && r.blocked) {
                    if (r.correction) { j.showStepErrors(); this._afterGo = { errors: true }; }
                    else this.checklist = { blocking: true };
                    return this.bump();
                }
                this.bump();
                return r.then(() => { this.refreshApp(); this._afterGo = { top: true }; this.bump(); });
            }

            /* ---------- values ---------- */
            case 'value': j.setValue(d.name, d.value, d.input); return this.bump();
            case 'corr-resp': j.setCorrResponse(d.id, d.text); return this.bump();
            case 'clear-review':
                delete S.data.reviewFlags[j.step().key]; j.changed();
                this.toast('Step confirmed', j.step().title);
                return this.bump();
            case 'driver': {
                const r = j.pickDriver(d.key, d.value);
                if (r) this.impact = { vm: j.impactVm(r.imp), patch: r.patch, imp: r.imp };
                return this.bump();
            }
            case 'guidelines': this.guidelinesFocus = d.focus || 'names'; return undefined;
            case 'guide-toggle': S.guideClosed[d.key] = !d.open; return undefined;

            /* ---------- proposed names ---------- */
            case 'nc-translit': return j.ncTransliterate(j.findField(d.name), true);
            case 'nc-check': return j.ncCheck(j.findField(d.name));
            case 'nc-use': {
                const f = j.findField(d.name);
                j.setValue(f.name, d.value, false); this.bump();
                return j.ncTransliterate(f, true).then(() => j.ncCheck(f));
            }

            case 'lr-dismiss': j.dismissLinked(d.key); return this.bump();
            case 'dg-goto': this.lrOpen = null; return this.goTo(j.indexOfType('doc-generation'));
            case 'ntr-goto': {
                this.lrOpen = null;
                const k = j.indexOfType('doc-generation');
                if (S.current === k) return focusKey('dg-ntr');
                return this.goTo(k, { focusTarget: 'dg-ntr' });
            }
            case 'na-goto': {
                this.lrOpen = null;
                const k = j.indexOfKey('initial');
                if (S.current === k) return focusKey('na-panel');
                return this.goTo(k, { focusTarget: 'na-panel' });
            }

            /* ---------- document generation + Document Notarization sub-service ---------- */
            case 'dg-generate': this.bump(); return j.generateDocs().then(() => this.bump());
            case 'ntr-create': j.createNotarization(); this.refreshApp(); return this.bump();
            case 'ntr-cancel': j.cancelNotarization(); this.refreshApp(); return this.bump();
            case 'ntr-simulate': j.simulateNotarization(d.to); this.refreshApp(); return this.bump();
            case 'ntr-slot': j.selectNotarySlot(d.slot); this.refreshApp(); return this.bump();
            case 'ntr-change-slot': j.changeNotarySlot(); this.refreshApp(); return this.bump();

            /* ---------- activities, officers, ownership, UBO, documents ---------- */
            case 'act-toggle': j.toggleActivity(d.name); return this.bump();
            case 'act-remove': j.toggleActivity(d.name, true); return this.bump();
            case 'act-main': j.setMainActivity(d.name); return this.bump();
            case 'officers': S.data.officers = d.officers; j.changed(); return this.bump();
            case 'ownership': S.data.ownership = d.state; j.changed(); return this.bump();
            case 'ubo-other': S.data.uboOther = d.list; j.changed(); return this.bump();
            case 'files': S.data.uploads = Object.assign({}, S.data.uploads, { [d.key]: d.files }); j.syncRecordDoc(d.key, d.files); j.changed(); return this.bump();
            case 'file-put': { // bulk upload: the file is under d.key only ('' = nowhere); d.update: only when it is still there
                if (S.readOnly || S.submitted || (d.key && !this.documentSlots.some((u) => u.key === d.key))) return undefined;
                const up = Object.assign({}, S.data.uploads), same = (f) => f.id === d.file.id;
                if (d.update && !(up[d.key] || []).some(same)) return undefined;
                Object.keys(up).forEach((k) => { if (k !== d.key && (up[k] || []).some(same)) up[k] = up[k].filter((f) => !same(f)); });
                const now = up[d.key] || [];
                if (d.key) up[d.key] = now.some(same) ? now.map((f) => (same(f) ? d.file : f)) : now.concat([d.file]);
                S.data.uploads = up; j.changed();
                return this.bump();
            }
            case 'rec-value': j.setRecordValue(d.step, d.rec, d.name, d.value); return this.bump();
            default: return undefined;
        }
    }

    /* ---------- header & modal buttons ---------- */
    handleHeaderButton(e) {
        const ds = e.currentTarget.dataset;
        this.handleAction({ detail: { act: ds.act, view: ds.view }, stopPropagation() {} });
    }
    closeChecklist() { this.checklist = null; }
    checklistAction() { const t = this.tally; this.checklist = null; this.goTo(t.open[0]); }
    closeImpact() { this.impact = null; }
    applyImpact() { const i = this.impact; this.impact = null; this.j.applyDrivers(i.patch, i.imp); this.bump(); }
    closeGuidelines() { this.guidelinesFocus = null; }
    closeSheet() { this.sheetOpen = false; }
    handleKey(e) { if (e.key === 'Escape' && this.sheetOpen) this.sheetOpen = false; }

    /* Service definition for the empty home state (no application yet) */
    get serviceSteps() { return DEFINITION.steps.length; }
}
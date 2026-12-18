import { LightningElement, api, wire } from 'lwc';
import { NavigationMixin } from 'lightning/navigation';
import { loadStyle } from 'lightning/platformResourceLoader';
import { ShowToastEvent } from 'lightning/platformShowToastEvent';
import { getRecord, getFieldValue } from 'lightning/uiRecordApi';
import ONBOARDING_ASSETS from '@salesforce/resourceUrl/onboardingAssets';
import LAST_MODIFIED from '@salesforce/schema/Service_Request__c.LastModifiedDate';
import getApplication from '@salesforce/apex/OnbOfficerController.getApplication';
import getDocumentFiles from '@salesforce/apex/OnbOfficerController.getDocumentFiles';
import store from 'c/onbStore';
import { Journey } from 'c/onbEngine';
import { stepperVm, stepHeaderVm, actionsVm, driversVm, reviewBlocks } from 'c/onbViewModels';
import { RETURNED_STATUSES } from 'c/onbContentConfig';
import { useRealToday } from 'c/onbDummyData';
import { fmtDate, download } from 'c/onbUtils';

const TOAST_VARIANT = { success: 'success', info: 'info', warning: 'warning', error: 'error' };

/**
 * c-onb-request-view - the service request as the applicant sees it in the portal, for Authority staff on the
 * Service Request record page.
 *
 * The portal's application view (stepper, every step, linked requests, review summary) built from the same
 * components and the same Journey, always read-only: whatever the status, nothing here changes the request.
 * Decisions (return for correction, approve) stay on the Review tab (c-onb-officer-review); when one is saved the
 * record changes and this view reloads.
 */
export default class OnbRequestView extends NavigationMixin(LightningElement) {
    @api recordId;

    j = null;
    rec = null;
    ready = false;
    error = '';
    version = 0;
    lrOpen = null;
    docFiles = {}; // Application_Document__c id -> { contentDocumentId, fileName, kind }
    _seenModified;

    connectedCallback() {
        useRealToday(true);
        Promise.all([loadStyle(this, ONBOARDING_ASSETS + '/css/portal.css').catch(() => undefined), this.load()])
            .finally(() => { this.ready = true; });
    }

    /* A decision saved on the Review tab (or the applicant's resubmission) changes the record: show the new state */
    @wire(getRecord, { recordId: '$recordId', fields: [LAST_MODIFIED] })
    wiredRecord({ data }) {
        if (!data) return;
        const m = getFieldValue(data, LAST_MODIFIED);
        if (this._seenModified !== undefined && m !== this._seenModified && this.ready) this.load();
        this._seenModified = m;
    }

    load() {
        // the files are extra: if they can't be listed, the application still shows (without file links)
        const files = getDocumentFiles({ requestId: this.recordId }).catch(() => []);
        return Promise.all([getApplication({ requestId: this.recordId }), files])
            .then(([rec, list]) => {
                this.error = '';
                const map = {};
                (list || []).forEach((f) => { map[f.documentId] = f; });
                this.docFiles = map;
                this.show(rec);
            })
            .catch((e) => { this.error = this.messageOf(e, 'The application could not be loaded.'); });
    }
    show(rec) {
        const keep = this.j ? this.j.S.current : 0;
        this.rec = rec;
        store.useRecord(rec);
        this.j = new Journey(store, { viewFull: true, readOnly: true });
        if (keep) this.j.goTo(keep);
        this.lrOpen = null;
        this.bump();
    }
    reload() {
        this.ready = false;
        this.load().finally(() => { this.ready = true; });
    }
    bump() { this.version++; }

    /* ---------------- shell ---------------- */
    get loading() { return !this.ready; }
    get hasJourney() { return !!this.j; }
    get S() { void this.version; return this.j ? this.j.S : {}; }
    get app() { void this.version; return this.S.req || {}; }
    get title() { return (this.j && this.j.companyName()) || this.app.applicant || (this.S.def && this.S.def.title) || ''; }
    /** The applicant is correcting: this view shows what was submitted, the open items are on the Review tab */
    get correctionNote() {
        const a = this.app, c = a.correction;
        if (RETURNED_STATUSES.indexOf(a.status) < 0 || !c || !c.items) return null;
        const n = c.items.length;
        return { title: 'With the applicant for correction', text: n + ' item' + (n === 1 ? '' : 's') + ' returned' + (c.dueBy ? ', due by ' + fmtDate(c.dueBy) : '') + '. This view shows the application as last submitted; see the Review tab for the items and the correction log.' };
    }
    get linked() { void this.version; return this.j ? this.j.linkedVm() : null; }
    /* linked request details, without the applicant's actions and the demonstration buttons */
    get requestPanel() {
        void this.version;
        const vm = this.lrOpen && this.j ? this.j.requestPanelVm(this.lrOpen) : null;
        return vm ? Object.assign({}, vm, { primary: null, cancel: false, demo: [] }) : null;
    }

    /* ---------------- application view (same view models as the portal) ---------------- */
    get stepper() { void this.version; return stepperVm(this.j); }
    get stepHeader() { void this.version; return stepHeaderVm(this.j); }
    get actions() {
        void this.version;
        const vm = actionsVm(this.j), last = this.j.steps().length - 1;
        // no "Done" back to the portal home here: the last step just stays
        return this.S.current >= last ? Object.assign({}, vm, { primaryLabel: 'First step', primaryAct: 'first', primaryAfter: false, primaryIcon: 'arrow-left' }) : vm;
    }
    get step() { void this.version; return this.j.step(); }
    get values() { void this.version; return { ...this.j.S.data }; }
    get noErrors() { return {}; }
    get noDocs() { return []; }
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
    get driversVm() { void this.version; return driversVm(this.j); }
    get docGenVm() { void this.version; return this.j.docGenVm(); }
    get nameApprovalVm() { void this.version; return this.j.nameApprovalVm(); }
    get ncRows() {
        void this.version;
        const out = {};
        this.j.ncFields(this.step).forEach((f) => { out[f.name] = this.j.ncRowVm(f); });
        this.j.ncFields(this.j.origStep(this.step.key) || {}).forEach((f) => { out[f.name] = this.j.ncRowVm(f); });
        return out;
    }
    get roleRules() { return this.j.roleRules(this.step); }
    get companyName() { return this.j.companyName(); }
    get officersLite() { return (this.values.officers || []).map((o) => ({ name: o.name, roles: o.roles, nationality: o.nationality, passport: o.passport, email: o.email })); }
    get sharesIndex() { return this.j.indexOfType('share-capital'); }
    get sharesTitle() { return this.j.step(this.sharesIndex).title; }
    get generatedCount() { void this.version; return this.j.generatedDocs().length; }
    get reviewBlocks() { void this.version; return reviewBlocks(this.j); }
    get tally() { void this.version; return this.j.tally(); }
    get readinessRows() { void this.version; return this.j.readinessVm(); }
    get shareSummary() { void this.version; return this.j.shareSummaryVm(); }
    get uboSummary() { void this.version; return this.j.uboSummaryVm(); }
    get fees() { void this.version; return this.j.fees(); }

    /* ---------------- actions: navigation only, nothing is saved ---------------- */
    handleAction(e) {
        e.stopPropagation();
        const d = e.detail || {}, j = this.j;
        if (!j) return;
        switch (d.act) {
            case 'goto': case 'corr-goto': this.goTo(d.index); break;
            case 'back': this.goTo(j.S.current - 1); break;
            case 'next': this.goTo(j.S.current + 1); break;
            case 'first': case 'done': this.goTo(0); break;
            case 'na-goto': this.lrOpen = null; this.goTo(j.indexOfKey('initial')); break;
            case 'dg-goto': case 'ntr-goto': this.lrOpen = null; this.goTo(j.indexOfType('doc-generation')); break;
            case 'lr-view': this.lrOpen = d.key; this.bump(); break;
            case 'lr-close': this.lrOpen = null; this.bump(); break;
            case 'file-preview': this.previewFile(d.contentDocumentId); break;
            case 'download': if (d.name) download(String(d.name).replace(/\W+/g, '_') + '.txt', d.name + '\n' + this.title + ' (demonstration placeholder)'); break;
            default: break; // edits, uploads, submissions: not possible here
        }
    }
    previewFile(contentDocumentId) {
        if (!contentDocumentId) return;
        this[NavigationMixin.Navigate]({ type: 'standard__namedPage', attributes: { pageName: 'filePreview' }, state: { selectedRecordId: contentDocumentId } });
    }
    goTo(i) {
        if (!this.j || i === undefined || i === null || !this.j.goTo(i)) return;
        this.bump();
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        requestAnimationFrame(() => {
            const el = this.refs && this.refs.step;
            if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); el.focus({ preventScroll: true }); }
        });
    }
    handleToast(e) {
        e.stopPropagation();
        const d = e.detail || {};
        this.toast(d.title, d.message, d.kind);
    }
    toast(title, message, kind) {
        this.dispatchEvent(new ShowToastEvent({ title, message: message || '', variant: TOAST_VARIANT[kind] || 'info' }));
    }
    messageOf(e, fallback) {
        return (e && e.body && (e.body.message || (e.body.pageErrors && e.body.pageErrors[0] && e.body.pageErrors[0].message))) || (e && e.message) || fallback;
    }
}

import { LightningElement, api, wire } from 'lwc';
import { loadStyle } from 'lightning/platformResourceLoader';
import { ShowToastEvent } from 'lightning/platformShowToastEvent';
import { notifyRecordUpdateAvailable } from 'lightning/uiRecordApi';
import { MessageContext, publish, subscribe, unsubscribe, APPLICATION_SCOPE } from 'lightning/messageService';
import REVIEW_CHANNEL from '@salesforce/messageChannel/OnbReview__c';
import ONBOARDING_ASSETS from '@salesforce/resourceUrl/onboardingAssets';
import getApplication from '@salesforce/apex/OnbOfficerController.getApplication';
import saveDecision from '@salesforce/apex/OnbOfficerController.saveDecision';
import getJourney from '@salesforce/apex/OnbOfficerController.getJourney';
import store from 'c/onbStore';
import { Journey, openRound } from 'c/onbEngine';
import { NAME_APPROVAL, applyJourney } from 'c/onbServiceConfig';
import { STAGE2_OPEN } from 'c/onbContentConfig';
import { todayIso, useRealToday } from 'c/onbDummyData';
import { fmtDate } from 'c/onbUtils';

const TOAST_VARIANT = { success: 'success', info: 'info', warning: 'warning', error: 'error' };

/**
 * c-onb-officer-review - the Authority's review of a company registration, on the Service Request record page.
 *
 * The same review console the portal simulates (c-onb-review-console): the officer picks what is missing, incorrect
 * or must be uploaded again - whole sections, single fields, single documents, or one record (an officer, a
 * shareholder) - with a comment each, and returns it; or approves the stage. Here each decision is saved to
 * Salesforce (OnbOfficerController.saveDecision): the status and stage change, the portal state carries the
 * correction so the applicant sees exactly those items open, and a Review Round with its Review Items is created.
 *
 * The decision is applied to the application exactly as the portal does it (c/onbStore + openRound), so the applicant's
 * portal reads the same shape it writes.
 *
 * Findings the officer marks "Return to applicant" in the review copilot (c-onb-officer-copilot) arrive on the OnbReview
 * message channel and are picked in the console; the item, the comment and what is still missing go back the same way.
 */
export default class OnbOfficerReview extends LightningElement {
    @api recordId;

    rec = null;          // OnbPortalController.PortalRequest
    app = {};
    appData = {};
    definition = null;
    ready = false;
    busy = false;
    error = '';

    @wire(MessageContext) messageContext;
    subscription = null;
    findings = [];       // marked "Return to applicant" in the copilot
    consoleEl = null;    // the console that already knows them

    connectedCallback() {
        useRealToday(true);
        this.subscription = subscribe(this.messageContext, REVIEW_CHANNEL, (m) => this.handleMessage(m), { scope: APPLICATION_SCOPE });
        this.tell('ready');
        Promise.all([loadStyle(this, ONBOARDING_ASSETS + '/css/portal.css').catch(() => undefined), this.load()])
            .finally(() => { this.ready = true; });
    }

    disconnectedCallback() { unsubscribe(this.subscription); this.subscription = null; }
    renderedCallback() {
        const cons = this.reviewConsole;
        if (cons && cons !== this.consoleEl) cons.syncFindings(this.findings); // a new console starts with an empty selection
        this.consoleEl = cons;
    }

    /* ---------------- the review copilot ---------------- */
    get reviewConsole() { return this.template.querySelector('c-onb-review-console'); }
    tell(type, payload) { publish(this.messageContext, REVIEW_CHANNEL, { recordId: this.recordId, type, payload: payload || {} }); }
    handleMessage(m) {
        if (!m || m.recordId !== this.recordId) return;
        const cons = this.reviewConsole, p = m.payload || {};
        if (m.type === 'findings') { this.findings = p.findings || []; if (cons) cons.syncFindings(this.findings); }
        else if (!cons) return;
        else if (m.type === 'setItem') cons.setFindingItem(p.id, p.item);
        else if (m.type === 'setComment') cons.setFindingComment(p.id, p.comment);
        else if (m.type === 'show') cons.showRequest();
    }
    handleFindingsState(e) { this.tell('state', e.detail); }
    handleFindingsRemoved(e) {
        this.findings = this.findings.filter((f) => e.detail.ids.indexOf(f.id) < 0);
        this.tell('removed', e.detail);
    }
    handleFindingFocus(e) { this.tell('focusFinding', e.detail); }

    get isBackend() { return true; }
    get showConsole() { return this.ready && !this.error && !!this.definition; }
    get loading() { return !this.ready; }

    load() {
        // the journey the application was submitted with (custom metadata snapshot), then the application itself
        return getJourney({ requestId: this.recordId })
            .then((json) => { if (json) applyJourney(json); }, () => undefined) // none: the built-in journey
            .then(() => getApplication({ requestId: this.recordId }))
            .then((rec) => { this.error = ''; this.show(rec); })
            .catch((e) => { 
                this.error = this.messageOf(e, 'The application could not be loaded.');
                this.tell('state', { available: false, reason: 'The review below could not be opened', options: [], links: {}, total: 0, missing: 0 });
            });
    }
    /** The submitted application, read-only, as the portal would show it to the Authority */
    show(rec) {
        this.rec = rec;
        store.useRecord(rec);
        const j = new Journey(store, { viewFull: true });
        this.app = store.getApp();
        this.appData = j.S.data;
        this.definition = j.S.origDef;
    }
    reload() { this.ready = false; this.load().finally(() => { this.ready = true; }); }

    /* ---------------- decisions ---------------- */
    handleAction(e) {
        e.stopPropagation();
        const d = e.detail || {};
        switch (d.act) {
            case 'officer-return': return this.decide('return', () => this.applyReturn(d.correction), d.correction);
            case 'officer-approve-1': return this.decide('approve-1', () => this.applyApprove1(d));
            case 'officer-approve-2': return this.decide('approve-2', () => this.applyApprove2(d));
            case 'officer-under-review': return this.decide('under-review', () => this.applyUnderReview());
            case 'officer-payment-received': return this.decide('payment-received', () => this.applyPayment());
            default: return undefined;
        }
    }
    handleToast(e) {
        e.stopPropagation();
        const d = e.detail || {};
        this.toast(d.title, d.message, d.kind);
    }

    /** Apply the decision to a fresh copy of the stored application, then save it */
    decide(decision, apply, correction) {
        if (this.busy || !this.rec) return undefined;
        this.busy = true;
        store.useRecord(this.rec); // start from what Salesforce holds (another tab may have used the store)
        const done = apply();
        const snap = store.snapshot();
        return saveDecision({
            requestId: this.recordId,
            decision,
            stateJson: JSON.stringify(snap.state),
            correctionJson: correction ? JSON.stringify(correction) : '',
            baseVersion: this.rec.version
        })
            .then((res) => {
                this.show(res.request);
                this.findings = [];
                const cons = this.reviewConsole;
                if (cons) cons.clearSelection();
                this.tell('saved', { decision }); // the copilot reloads its findings: returned ones are no longer picked
                this.toast(done.title, res.message || done.text, 'success');
                notifyRecordUpdateAvailable([{ recordId: this.recordId }]).catch(() => undefined);
            })
            .catch((err) => {
                this.toast('Not saved', this.messageOf(err, 'The decision could not be saved.'), 'error');
                store.useRecord(this.rec); // drop the unsaved change
            })
            .finally(() => { this.busy = false; });
    }

    /* The same changes the portal's simulated officer makes (customerOnboardingPortal officer*) */
    applyReturn(correction) {
        const app = store.getApp(), n = correction.items.length, stage = correction.stage || 1;
        const log = openRound(app, correction, stage === 2 ? 'documents' : 'correction'), round = log[log.length - 1];
        store.saveApp({ status: 'Returned for correction', correction, corrections: log, updatedOn: todayIso() });
        store.log({ who: 'Authority', icon: 'flag', title: 'Stage ' + stage + ' returned for correction · ' + round.label,
            text: n + ' item' + (n > 1 ? 's' : '') + ' to correct by ' + fmtDate(correction.dueBy) + '.', round: round.no, phase: 'returned' });
        return { title: 'Returned for correction', text: n + ' item' + (n > 1 ? 's' : '') + ' sent to the applicant.' };
    }
    applyApprove1(d) {
        const patch = { status: STAGE2_OPEN, stage: 2, correction: null, updatedOn: todayIso(), stage1: { approvedOn: todayIso(), by: d.team, checks: d.checks, comment: d.comment || '' } };
        if (d.name) {
            const until = new Date(todayIso() + 'T00:00:00Z');
            until.setUTCDate(until.getUTCDate() + NAME_APPROVAL.reservationDays);
            patch.nameApproval = { status: 'Approved', approved: d.name, decidedOn: todayIso(), decidedBy: NAME_APPROVAL.authority,
                reservationNo: 'RSV-' + todayIso().slice(0, 4) + '-' + this.app.id, reservedUntil: until.toISOString().slice(0, 10) };
        }
        store.saveApp(patch);
        if (d.name) store.log({ who: 'Authority', icon: 'check-circle', title: 'Name approved and reserved', text: d.name.en + ' · reserved until ' + fmtDate(patch.nameApproval.reservedUntil) });
        store.log({ who: 'Authority', icon: 'shield', title: 'Stage 1 approved', text: 'Officers, shareholders and beneficial owners verified · Stage 2 (documents) is open.' });
        return { title: 'Stage 1 approved', text: 'Stage 2 is now open for the applicant.' };
    }
    applyApprove2(d) {
        const licence = 'BL-' + String(this.app.srNo || '').replace(/\D/g, '').replace(/^0+/, '');
        store.saveApp({ status: 'Licence issued', correction: null, updatedOn: todayIso(), licenceNo: licence, stage2Approved: { approvedOn: todayIso(), by: d.team, checks: d.checks } });
        store.log({ who: 'Authority', icon: 'check-circle', title: 'Stage 2 approved', text: 'Documents verified.' });
        store.log({ who: 'Authority', icon: 'file-check', title: 'Licence issued', text: 'Licence ' + licence + ' issued.' });
        return { title: 'Licence issued', text: 'Stage 2 approved.' };
    }
    applyUnderReview() {
        store.log({ who: 'Authority', icon: 'eye', title: 'Review started', text: 'The Authority is reviewing your application.' });
        store.saveApp({ status: 'Under review', correction: null, updatedOn: todayIso() });
        return { title: 'Review started', text: 'Choose what to send back, or approve the stage.' };
    }
    applyPayment() {
        const app = store.getApp(), p = app.payment || {};
        store.log({ who: 'Authority', icon: 'receipt', title: 'Additional fee received', text: (p.invoice ? 'Invoice ' + p.invoice + ' paid' : 'Payment received') + ' · the review continues.' });
        store.saveApp({ status: 'Under review', payment: Object.assign({}, p, { paidOn: todayIso() }), updatedOn: todayIso() });
        return { title: 'Payment received', text: 'The review continues.' };
    }

    /* ---------------- helpers ---------------- */
    toast(title, message, kind) {
        this.dispatchEvent(new ShowToastEvent({ title, message: message || '', variant: TOAST_VARIANT[kind] || 'info' }));
    }
    messageOf(e, fallback) {
        return (e && e.body && (e.body.message || (e.body.pageErrors && e.body.pageErrors[0] && e.body.pageErrors[0].message))) || (e && e.message) || fallback;
    }
}

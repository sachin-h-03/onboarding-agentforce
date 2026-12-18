import { LightningElement, api } from 'lwc';
import { ShowToastEvent } from 'lightning/platformShowToastEvent';
import { NavigationMixin } from 'lightning/navigation';
import getCopilot from '@salesforce/apex/OnbOfficerAiController.getCopilot';
import generateSummary from '@salesforce/apex/OnbOfficerAiController.generateSummary';
import runChecks from '@salesforce/apex/OnbOfficerAiController.runChecks';
import decideFinding from '@salesforce/apex/OnbOfficerAiController.decideFinding';

const SEV_ORDER = { Critical: 0, Warning: 1, Info: 2 };
const SEV_CLS = { Critical: 'cp-sev cp-sev_critical', Warning: 'cp-sev cp-sev_warning', Info: 'cp-sev cp-sev_info' };
const SEV_ICON = { Critical: 'utility:error', Warning: 'utility:warning', Info: 'utility:info' };
const sevRank = (f) => (f.severity in SEV_ORDER ? SEV_ORDER[f.severity] : 3);
const SEV_VARIANT = { Critical: 'error', Warning: 'warning', Info: '' };

/**
 * c-onb-officer-copilot - review copilot for the Authority's case officer (Service Request record page).
 *   I1 Summary            AI summary of the application (OnbOfficerAiController.generateSummary), marked out of date when
 *                         the application changed since it was written.
 *   I2 Consistency checks rule findings + AI observations (runChecks); the officer marks each one "Return to applicant"
 *                         or "Accept as is". Nothing here changes the application: returning is done in the review console.
 */
export default class OnbOfficerCopilot extends NavigationMixin(LightningElement) {
    @api recordId;

    data = null;
    loading = true;
    error = '';
    summarising = false;
    checking = false;
    deciding = null; // finding id
    showDecided = false;

    connectedCallback() { this.load(); }

    load() {
        this.loading = true;
        return getCopilot({ requestId: this.recordId })
            .then((d) => { this.data = d; this.error = ''; })
            .catch((e) => { this.error = this.msg(e, 'The copilot could not be loaded.'); })
            .finally(() => { this.loading = false; });
    }

    /* ---------------- summary (I1) ---------------- */
    get summary() {
        if (!this.data || !this.data.summaryJson) return null;
        let s;
        try { s = JSON.parse(this.data.summaryJson) || {}; } catch (e) { return null; }
        const list = (a) => (Array.isArray(a) ? a : []).filter(Boolean).map((t, i) => ({ key: 'k' + i, text: t }));
        return {
            headline: s.headline || '',
            facts: (Array.isArray(s.facts) ? s.facts : []).filter((f) => f && f.label).map((f, i) => ({ key: 'f' + i, label: f.label, value: f.value || '—' })),
            ownership: s.ownership || '',
            since: list(s.sinceLastReturn),
            attention: list(s.attention)
        };
    }
    get hasSince() { const s = this.summary; return !!(s && s.since.length); }
    get hasAttention() { const s = this.summary; return !!(s && s.attention.length); }
    get summaryMeta() { return this.data && this.data.summaryAt ? 'Written ' + this.when(this.data.summaryAt) + (this.data.summaryBy ? ' for ' + this.data.summaryBy : '') : ''; }
    get summaryStale() { return !!(this.data && this.data.summaryJson && this.data.summaryStale); }
    get summaryLabel() { return this.summary ? 'Refresh summary' : 'Write summary'; }

    writeSummary() {
        this.summarising = true;
        generateSummary({ requestId: this.recordId })
            .then((d) => { this.data = d; })
            .catch((e) => this.toast('Summary not written', this.msg(e, 'The AI summary could not be written.'), 'error'))
            .finally(() => { this.summarising = false; });
    }

    /* ---------------- checks (I2) ---------------- */
    get findings() {
        const rows = ((this.data && this.data.findings) || []).map((f) => {
            const decided = f.decision && f.decision !== 'Pending';
            const resolved = f.status === 'Resolved';
            return {
                ...f,
                sevCls: SEV_CLS[f.severity] || SEV_CLS.Info,
                sevIcon: SEV_ICON[f.severity] || SEV_ICON.Info,
                sevVariant: SEV_VARIANT[f.severity] || '',
                isAi: f.source === 'AI',
                decided, resolved,
                rowCls: 'cp-finding' + (decided || resolved ? ' cp-finding_decided' : ''),
                decisionText: resolved ? 'Fixed since - no longer raised' : f.decision === 'Accepted' ? 'Accepted as is' : f.decision === 'Return to applicant' ? 'To return to the applicant' : '',
                decisionCls: 'cp-decision' + (f.decision === 'Return to applicant' && !resolved ? ' cp-decision_return' : ''),
                busy: this.deciding === f.id,
                hasDoc: !!f.contentDocumentId,
                lines: String(f.explanation || '').split('\n').filter(Boolean).map((t, i) => ({ key: 'l' + i, text: t }))
            };
        });
        rows.sort((a, b) => (a.decided || a.resolved ? 1 : 0) - (b.decided || b.resolved ? 1 : 0) || sevRank(a) - sevRank(b) || (a.isAi ? 1 : 0) - (b.isAi ? 1 : 0));
        return rows;
    }
    get openFindings() { return this.findings.filter((f) => !f.decided && !f.resolved); }
    get decidedFindings() { return this.findings.filter((f) => f.decided || f.resolved); }
    get hasOpen() { return this.openFindings.length > 0; }
    get hasDecided() { return this.decidedFindings.length > 0; }
    get checksRun() { return !!(this.data && this.data.checksAt); }
    get noFindings() { return this.checksRun && !this.hasOpen; }
    get checksMeta() { return this.checksRun ? 'Last run ' + this.when(this.data.checksAt) + (this.data.checksBy ? ' by ' + this.data.checksBy : '') : 'Not run yet'; }
    get checksNote() { return this.data && this.data.checksNote; }
    get showIntro() { return !this.checksRun && !this.checking && !this.hasOpen; }
    get counts() {
        const c = { Critical: 0, Warning: 0, Info: 0 };
        this.openFindings.forEach((f) => { c[f.severity] = (c[f.severity] || 0) + 1; });
        return [
            { key: 'c', label: c.Critical + ' critical', cls: 'cp-count cp-count_critical', show: c.Critical > 0 },
            { key: 'w', label: c.Warning + ' warning' + (c.Warning === 1 ? '' : 's'), cls: 'cp-count cp-count_warning', show: c.Warning > 0 },
            { key: 'i', label: c.Info + ' info', cls: 'cp-count cp-count_info', show: c.Info > 0 }
        ].filter((x) => x.show);
    }
    get toReturn() { return this.findings.filter((f) => f.decision === 'Return to applicant' && !f.resolved).length; }
    get toReturnText() { const n = this.toReturn; return n ? n + ' finding' + (n > 1 ? 's' : '') + ' marked to return - select the matching items in the review console below and add them to the return.' : ''; }
    get decidedToggleLabel() { return (this.showDecided ? 'Hide' : 'Show') + ' decided (' + this.decidedFindings.length + ')'; }
    get checksLabel() { return this.checksRun ? 'Run checks again' : 'Run checks'; }

    check() {
        this.checking = true;
        runChecks({ requestId: this.recordId })
            .then((d) => {
                this.data = d;
                const n = this.openFindings.length;
                this.toast('Checks complete', n ? n + ' finding' + (n > 1 ? 's' : '') + ' to review.' : 'No open findings.', n ? 'info' : 'success');
            })
            .catch((e) => this.toast('Checks not run', this.msg(e, 'The checks could not be run.'), 'error'))
            .finally(() => { this.checking = false; });
    }
    decide(e) {
        const id = e.currentTarget.dataset.id, decision = e.currentTarget.dataset.decision;
        this.deciding = id;
        decideFinding({ findingId: id, decision })
            .then((d) => { this.data = d; })
            .catch((err) => this.toast('Not saved', this.msg(err, 'The decision could not be saved.'), 'error'))
            .finally(() => { this.deciding = null; });
    }
    toggleDecided() { this.showDecided = !this.showDecided; }
    openDoc(e) {
        this[NavigationMixin.Navigate]({ type: 'standard__namedPage', attributes: { pageName: 'filePreview' }, state: { selectedRecordId: e.currentTarget.dataset.doc } });
    }

    /* ---------------- helpers ---------------- */
    get busyAny() { return this.summarising || this.checking; }
    when(iso) {
        try { return new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)); } catch (e) { return iso; }
    }
    toast(title, message, variant) { this.dispatchEvent(new ShowToastEvent({ title, message, variant })); }
    msg(e, fallback) {
        return (e && e.body && (e.body.message || (e.body.pageErrors && e.body.pageErrors[0] && e.body.pageErrors[0].message))) || (e && e.message) || fallback;
    }
}

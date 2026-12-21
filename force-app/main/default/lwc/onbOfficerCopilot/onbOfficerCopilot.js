import { LightningElement, api, wire } from 'lwc';
import { ShowToastEvent } from 'lightning/platformShowToastEvent';
import { NavigationMixin } from 'lightning/navigation';
import getCopilot from '@salesforce/apex/OnbOfficerAiController.getCopilot';
import generateSummary from '@salesforce/apex/OnbOfficerAiController.generateSummary';
import runChecks from '@salesforce/apex/OnbOfficerAiController.runChecks';
import decideFindings from '@salesforce/apex/OnbOfficerAiController.decideFindings';
import { MessageContext, publish, subscribe, unsubscribe, APPLICATION_SCOPE } from 'lightning/messageService';
import REVIEW_CHANNEL from '@salesforce/messageChannel/OnbReview__c';
import { findingWording } from 'c/onbFindingTargets';

const SEV_ORDER = { Critical: 0, Warning: 1, Info: 2 };
const SEV_CLS = { Critical: 'cp-sev cp-sev_critical', Warning: 'cp-sev cp-sev_warning', Info: 'cp-sev cp-sev_info' };
const SEV_ICON = { Critical: 'utility:error', Warning: 'utility:warning', Info: 'utility:info' };
const sevRank = (f) => (f.severity in SEV_ORDER ? SEV_ORDER[f.severity] : 3);
const SEV_VARIANT = { Critical: 'error', Warning: 'warning', Info: '' };
const RETURN = 'Return to applicant';
const SAVE_DELAY = 800; // ms after the last change of an item or comment
/** Marked to return and not sent yet: part of the correction request below */
const isReturning = (f) => f.decision === RETURN && f.status === 'Open';

/**
 * c-onb-officer-copilot - review copilot for the Authority's case officer (Service Request record page).
 *   I1 Summary            AI summary of the application (OnbOfficerAiController.generateSummary), marked out of date when
 *                         the application changed since it was written.
 *   I2 Consistency checks rule findings + AI observations (runChecks); the officer marks each one "Return to applicant"
 *                         or "Accept as is". Nothing here changes the application: returning is done in the review console.
 *                         "Return to applicant" picks the matching item in the console at once (OnbReview message channel)
 *                         and opens its item and comment on the finding, so nothing has to be looked up or typed twice.
 *                         Both screens edit the same pick; the copilot keeps item and comment on the finding, so they
 *                         are still there after a reload. A finding leaves the request when its decision is undone or
 *                         its item is unticked below.
 * The card and each of the two sections can be collapsed; the finding counts stay visible.
 */
export default class OnbOfficerCopilot extends NavigationMixin(LightningElement) {
    @api recordId;

    data = null;
    loading = true;
    error = '';
    summarising = false;
    checking = false;
    showDecided = false;
    review = null;   // state of the correction request below: { available, reason, replaces, stage, options, links, total, missing }
    drafts = {};     // finding id → comment while the officer is typing in it
    unsaved = {};    // finding id → { item, comment } not stored yet
    focusId = null;  // finding to put the cursor in once its item is known
    saveTimer = null;
    queue = Promise.resolve(); // saves run one after the other
    subscription = null;

    @wire(MessageContext) messageContext;
    open = { card: true, summaryPart: true, checksPart: true }; // what is expanded

    connectedCallback() {
        this.subscription = subscribe(this.messageContext, REVIEW_CHANNEL, (m) => this.handleMessage(m), { scope: APPLICATION_SCOPE });
        this.load();
    }
    disconnectedCallback() { this.flush(); unsubscribe(this.subscription); this.subscription = null; }
    renderedCallback() {
        this.template.querySelectorAll('select[data-item]').forEach((el) => { if (el.value !== el.dataset.item) el.value = el.dataset.item; });
        if (!this.focusId || !this.review || !this.review.links[this.focusId]) return;
        const id = this.focusId, hasItem = !!this.review.links[id].item;
        const el = this.template.querySelector((hasItem ? 'lightning-textarea' : 'select') + '[data-id="' + id + '"]');
        if (el) { this.focusId = null; el.focus(); }
    }

    load() {
        this.loading = !this.data; // a refresh keeps the screen as it is
        return this.flush()
            .then(() => getCopilot({ requestId: this.recordId }))
            .then((d) => { this.show(d); this.error = ''; })
            .catch((e) => { this.error = this.msg(e, 'The copilot could not be loaded.'); })
            .finally(() => { this.loading = false; });
    }

    show(d) { this.data = d; this.sendFindings(); }

    /* ---------------- the correction request below (c-onb-officer-review) ---------------- */
    tell(type, payload) { publish(this.messageContext, REVIEW_CHANNEL, { recordId: this.recordId, type, payload }); }
    sendFindings() {
        if (!this.data) return;
        this.tell('findings', { findings: (this.data.findings || []).filter(isReturning).map((f) => ({ id: f.id, key: f.key, source: f.source, title: f.title, explanation: f.explanation,
            requirementKey: f.requirementKey, documentId: f.documentId, item: f.item, comment: f.comment })) });
    }
    handleMessage(m) {
        if (!m || m.recordId !== this.recordId) return;
        const p = m.payload || {};
        if (m.type === 'ready') this.sendFindings();
        else if (m.type === 'state') this.takeState(p);
        else if (m.type === 'saved') this.load();
        else if (m.type === 'focusFinding') this.focusFinding(p.id);
        else if (m.type === 'removed') {
            const n = p.ids.length;
            this.setDecision(p.ids, 'Pending');
            this.toast('Finding' + (n > 1 ? 's' : '') + ' open again', n > 1 ? n + ' findings are no longer part of the return.' : 'It is no longer part of the return.', 'info');
        }
    }
    /** Item and comment as they are in the request: kept on the finding */
    takeState(state) {
        this.review = state;
        const changed = {};
        ((this.data && this.data.findings) || []).filter(isReturning).forEach((f) => {
            const l = state.links[f.id];
            if (l && ((f.item || '') !== l.item || (f.comment || '') !== l.comment)) changed[f.id] = { item: l.item, comment: l.comment };
        });
        if (!Object.keys(changed).length) return;
        this.patch(changed);
        this.unsaved = { ...this.unsaved, ...changed };
        clearTimeout(this.saveTimer);
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        this.saveTimer = setTimeout(() => this.flush(), SAVE_DELAY);
    }
    patch(byId) { this.data = { ...this.data, findings: this.data.findings.map((f) => (byId[f.id] ? { ...f, ...byId[f.id] } : f)) }; }
    /** Store what is not stored yet; resolves when every save so far is done */
    flush() {
        clearTimeout(this.saveTimer);
        const changes = Object.keys(this.unsaved).map((id) => ({ id, ...this.unsaved[id] }));
        this.unsaved = {};
        return changes.length ? this.save(changes) : this.queue;
    }
    save(changes) {
        this.queue = this.queue.then(() => decideFindings({ requestId: this.recordId, changesJson: JSON.stringify(changes) }))
            .catch((err) => {
                this.toast('Not saved', this.msg(err, 'The decision could not be saved.'), 'error');
                // show what Salesforce holds (not through load(): it waits for this queue)
                return getCopilot({ requestId: this.recordId }).then((d) => this.show(d)).catch(() => undefined);
            });
        return this.queue;
    }
    focusFinding(id) {
        this.open = { ...this.open, card: true, checksPart: true };
        this.focusId = id;
        const el = this.template.querySelector('li[data-finding="' + id + '"]');
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }

    /* ---------------- expand / collapse ---------------- */
    get cardClosed() { return !this.open.card; }
    get cardExpanded() { return String(this.open.card); }
    get cardIcon() { return this.open.card ? 'utility:chevrondown' : 'utility:chevronright'; }
    get summaryPartClosed() { return !this.open.summaryPart; }
    get summaryPartExpanded() { return String(this.open.summaryPart); }
    get summaryPartIcon() { return this.open.summaryPart ? 'utility:chevrondown' : 'utility:chevronright'; }
    get checksPartClosed() { return !this.open.checksPart; }
    get checksPartExpanded() { return String(this.open.checksPart); }
    get checksPartIcon() { return this.open.checksPart ? 'utility:chevrondown' : 'utility:chevronright'; }
    toggle(e) { const k = e.currentTarget.dataset.part; this.open = { ...this.open, [k]: !this.open[k] }; }
    expand(k) { this.open = { ...this.open, [k]: true }; }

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

    /** An answer that took a while must not undo what the officer decided meanwhile */
    keepTyped(d) {
        const mine = {};
        ((this.data && this.data.findings) || []).forEach((f) => { mine[f.id] = f; });
        return { ...d, findings: d.findings.map((f) => (mine[f.id] ? { ...f, decision: mine[f.id].decision, status: mine[f.id].status, item: mine[f.id].item, comment: mine[f.id].comment } : f)) };
    }
    writeSummary() {
        this.summarising = true;
        this.expand('summaryPart'); // show the result
        this.flush().then(() => generateSummary({ requestId: this.recordId }))
            .then((d) => { this.show(this.keepTyped(d)); })
            .catch((e) => this.toast('Summary not written', this.msg(e, 'The AI summary could not be written.'), 'error'))
            .finally(() => { this.summarising = false; });
    }

    /* ---------------- checks (I2) ---------------- */
    get findings() {
        const rows = ((this.data && this.data.findings) || []).map((f) => {
            const decided = f.decision && f.decision !== 'Pending';
            const resolved = f.status === 'Resolved', returning = isReturning(f), sent = f.status === 'Returned';
            return {
                ...f,
                ...(returning ? this.returnVm(f) : {}),
                returning, closed: !returning && (decided || resolved),
                canUndo: decided && !resolved && !(sent && this.review && this.review.replaces),
                undoLabel: sent ? 'Reopen' : 'Undo',
                sevCls: SEV_CLS[f.severity] || SEV_CLS.Info,
                sevIcon: SEV_ICON[f.severity] || SEV_ICON.Info,
                sevVariant: SEV_VARIANT[f.severity] || '',
                isAi: f.source === 'AI',
                decided, resolved,
                rowCls: 'cp-finding' + (returning ? ' cp-finding_return' : decided || resolved ? ' cp-finding_decided' : ''),
                decisionText: resolved ? 'Fixed since - no longer raised' : f.decision === 'Accepted' ? 'Accepted as is' : sent ? 'Returned to the applicant' : '',
                decisionCls: 'cp-decision' + (sent ? ' cp-decision_return' : ''),
                hasDoc: !!f.contentDocumentId,
                lines: String(f.explanation || '').split('\n').filter(Boolean).map((t, i) => ({ key: 'l' + i, text: t }))
            };
        });
        rows.sort((a, b) => (a.closed ? 1 : 0) - (b.closed ? 1 : 0) || sevRank(a) - sevRank(b) || (a.isAi ? 1 : 0) - (b.isAi ? 1 : 0));
        return rows;
    }
    /** Item and comment of a finding that goes back to the applicant */
    returnVm(f) {
        const r = this.review, l = r && r.available && r.links[f.id], groups = [];
        if (!l) return { editable: false, waitText: r && !r.available ? r.reason + '. This finding is added to the correction request once items can be returned.' : 'Adding it to the correction request…' };
        r.options.forEach((o) => {
            let g = groups[groups.length - 1];
            if (!g || g.label !== o.group) { g = { key: o.group, label: o.group, options: [] }; groups.push(g); }
            g.options.push({ key: o.value, value: o.value, label: o.label, selected: o.value === l.item });
        });
        const comment = this.drafts[f.id] === undefined ? l.comment : this.drafts[f.id], wording = findingWording(f);
        return {
            editable: true, itemValue: l.item, noItem: !l.item, groups, itemId: 'item-' + f.id, noneSelected: !l.item, comment,
            ready: l.ok, stateText: !l.item ? 'Choose an item' : l.ok ? 'In the return' : 'Comment needed', stateCls: 'cp-state' + (l.ok ? ' cp-state_ok' : ' cp-state_todo'),
            itemHelp: !l.item ? 'No single item clearly matches this finding.' + (r.stage === 2 ? ' Stage 1 is approved, so only Stage 2 documents can be returned.' : '') : '',
            canUseWording: !!wording && !comment.includes(wording),
            sharedText: l.sharedWith.length ? 'Same item as “' + l.sharedWith.join('”, “') + '”: the applicant gets one comment for both.' : ''
        };
    }
    /** Still to decide, or going back: these stay where they are, so a click never moves the finding away */
    get openFindings() { return this.findings.filter((f) => !f.closed); }
    get pendingFindings() { return this.findings.filter((f) => !f.closed && !f.returning); }
    get decidedFindings() { return this.findings.filter((f) => f.closed); }
    get hasOpen() { return this.openFindings.length > 0; }
    get hasDecided() { return this.decidedFindings.length > 0; }
    get checksRun() { return !!(this.data && this.data.checksAt); }
    get noFindings() { return this.checksRun && !this.hasOpen; }
    get checksMeta() { return this.checksRun ? 'Last run ' + this.when(this.data.checksAt) + (this.data.checksBy ? ' by ' + this.data.checksBy : '') : 'Not run yet'; }
    get checksNote() { return this.data && this.data.checksNote; }
    get showIntro() { return !this.checksRun && !this.checking && !this.hasOpen; }
    get counts() {
        const c = { Critical: 0, Warning: 0, Info: 0 };
        this.pendingFindings.forEach((f) => { c[f.severity] = (c[f.severity] || 0) + 1; });
        return [
            { key: 'c', label: c.Critical + ' critical', cls: 'cp-count cp-count_critical', show: c.Critical > 0 },
            { key: 'w', label: c.Warning + ' warning' + (c.Warning === 1 ? '' : 's'), cls: 'cp-count cp-count_warning', show: c.Warning > 0 },
            { key: 'i', label: c.Info + ' info', cls: 'cp-count cp-count_info', show: c.Info > 0 }
        ].filter((x) => x.show);
    }
    /* what the request below holds, so the officer can finish without searching for it */
    get requestBar() {
        const n = this.findings.filter((f) => f.returning).length, r = this.review;
        if (!n || !r || !r.available) return null;
        const todo = Object.values(r.links).filter((l) => !l.item).length;
        const left = [todo ? todo + (todo > 1 ? ' findings need' : ' finding needs') + ' an item' : '', r.missing ? r.missing + (r.missing > 1 ? ' items need' : ' item needs') + ' a comment' : ''].filter(Boolean).join(', ');
        return { title: n + ' finding' + (n > 1 ? 's' : '') + ' to return · ' + r.total + ' item' + (r.total === 1 ? '' : 's') + ' in the correction request',
            text: (left ? left + '.' : 'Ready to send.') + (r.replaces ? ' The application is already with the applicant: sending again replaces that request.' : ' Nothing is sent until you return it.') };
    }
    get blockedReview() { return !!(this.review && !this.review.available); }
    get returnOff() { return this.checking || this.blockedReview; } // the checks rewrite the findings
    get returnOffText() { return this.blockedReview && this.pendingFindings.length ? this.review.reason + ' - findings can be returned once the application is under review.' : ''; }
    goToRequest() { this.tell('show', {}); }
    get decidedToggleLabel() { return (this.showDecided ? 'Hide' : 'Show') + ' decided (' + this.decidedFindings.length + ')'; }
    get checksLabel() { return this.checksRun ? 'Run checks again' : 'Run checks'; }

    check() {
        this.checking = true;
        this.expand('checksPart');
        this.flush().then(() => runChecks({ requestId: this.recordId }))
            .then((d) => {
                this.show(d);
                const n = this.pendingFindings.length;
                this.toast('Checks complete', n ? n + ' finding' + (n > 1 ? 's' : '') + ' to review.' : 'No open findings.', n ? 'info' : 'success');
            })
            .catch((e) => this.toast('Checks not run', this.msg(e, 'The checks could not be run.'), 'error'))
            .finally(() => { this.checking = false; });
    }
    decide(e) {
        const id = e.currentTarget.dataset.id, decision = e.currentTarget.dataset.decision;
        if (decision === RETURN) this.focusId = id; // next: check the item, write the comment
        this.setDecision([id], decision);
    }
    /** Shown at once and saved behind it; the request below follows */
    setDecision(ids, decision) {
        const byId = {}, status = decision === 'Accepted' ? 'Dismissed' : 'Open';
        ids.forEach((id) => {
            byId[id] = decision === 'Pending' ? { decision, status, item: null } : { decision, status };
            delete this.unsaved[id];
            delete this.drafts[id];
        });
        this.patch(byId);
        this.save(ids.map((id) => ({ id, decision })));
        this.sendFindings();
    }
    handleItem(e) {
        const id = e.target.dataset.id;
        this.focusId = id;
        this.tell('setItem', { id, item: e.target.value });
    }
    handleComment(e) {
        const id = e.target.dataset.id, comment = e.detail.value;
        this.drafts = { ...this.drafts, [id]: comment };
        this.tell('setComment', { id, comment });
    }
    handleCommentDone(e) {
        const next = { ...this.drafts };
        delete next[e.target.dataset.id];
        this.drafts = next;
        this.flush();
    }
    handleUseWording(e) {
        const id = e.currentTarget.dataset.id, f = this.findings.filter((x) => x.id === id)[0];
        const comment = (f.comment || '').trim() ? f.comment.trim() + '\n' + findingWording(f) : findingWording(f);
        this.tell('setComment', { id, comment });
        this.focusId = id;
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

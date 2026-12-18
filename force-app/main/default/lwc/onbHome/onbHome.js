import { LightningElement, api } from 'lwc';
import { SERVICE, DEFINITION, NAME_APPROVAL, STAGE_INFO } from 'c/onbServiceConfig';
import { STAGES, stageIndex, WHAT_NEXT, SUPPORT, GUIDELINES, RETURNED_STATUSES, STAGE2_OPEN } from 'c/onbContentConfig';
import { LICENCE_DOCS, todayIso } from 'c/onbDummyData';
import { resolve, invoiceTotal, isStage2 } from 'c/onbRules';
import { fire, fmtDate, money, licenceNo } from 'c/onbUtils';

/**
 * c-onb-home - the onboarding home (prototype js/pages/home.js).
 * One application, one status, one clear next action.
 * @api app (application record), appData (application values), user, hasCorrDraft, hasS2Draft, businessPortalUrl
 * fires onbaction: nav {view}, pay, paystatus, ask, download {name}
 */
export default class OnbHome extends LightningElement {
    @api app = {};
    @api appData = {};
    @api user = {};
    @api hasCorrDraft = false;
    @api businessPortalUrl = '';

    support = SUPPORT;
    get serviceTitle() { return SERVICE.name; } // the journey can be replaced after load

    get status() { return this.app.status; }
    get welcome() { return 'Welcome, ' + (this.user.firstName || ''); }
    get company() { const a = this.app.nameApproval; return (a && a.approved && a.approved.en) || this.appData.name1En || this.app.applicant || 'Your company'; }
    get stage() { return this.app.stage || 1; }
    get isDraft() { return this.status === 'Draft'; }
    get isStage2Open() { return this.status === STAGE2_OPEN; }
    get isCorrection() { return RETURNED_STATUSES.indexOf(this.status) > -1 && !!this.app.correction; }
    get corrStage() { return (this.app.correction && this.app.correction.stage) || 1; }
    get fixesTitle() { return this.corrStage === 2 ? 'Documents to replace (Stage 2)' : 'What to correct (Stage 1)'; }
    get fixesSub() { return 'Only these items are open - a section, a single record, a field or a document. Everything else stays as you submitted it.'; }
    get hasPayment() { return !!this.app.payment && (this.status === 'Returned for payment' || this.status === 'Payment under verification'); }
    get payDue() { return this.status === 'Returned for payment'; }
    get isIssued() { return this.status === 'Licence issued'; }
    get issuedOn() { return fmtDate(todayIso()); }
    get corrCta() { return this.hasCorrDraft ? 'Continue' : 'Start'; }
    get guideCount() { return GUIDELINES.length; }

    btn(key, label, opts) { return Object.assign({ key, label, cls: 'btn ' + (opts.variant || 'btn-secondary') }, opts); }

    get hero() {
        const app = this.app, c = app.correction, p = app.payment, a = app.nameApproval;
        let h;
        switch (this.status) {
            case 'Draft':
                h = { tone: 'neutral', icon: 'edit', title: 'Finish Stage 1 of your application', text: this.draftText,
                    cta: [this.btn('a', 'Continue application', { variant: 'btn-primary btn-lg', act: 'nav', view: 'application', after: 'arrow-right' }),
                        this.btn('b', 'Service details & guidelines', { act: 'nav', view: 'service', icon: 'book-open' })] };
                break;
            case STAGE2_OPEN:
                h = { tone: 'success', icon: 'check-circle', title: 'Stage 1 approved - upload your documents', text: (a && a.approved ? '“' + a.approved.en + '” is approved and reserved. ' : 'Your officers, shareholders and beneficial owners are verified. ') + 'Generate your documents, have them signed and notarised, upload them with your supporting documents, then submit Stage 2.',
                    meta: [app.stage1 ? { pre: 'Stage 1 approved ', value: fmtDate(app.stage1.approvedOn) } : null, a && a.reservedUntil ? { pre: 'Name reserved until ', value: fmtDate(a.reservedUntil), strong: true } : null].filter(Boolean),
                    cta: [this.btn('a', this.hasS2Draft ? 'Continue Stage 2' : 'Start Stage 2', { variant: 'btn-primary btn-lg', act: 'nav', view: 'application', icon: 'upload' })] };
                break;
            case 'Under review':
                h = this.stage === 2
                    ? { tone: 'info', icon: 'eye', title: 'We’re checking your documents', text: 'Stage 2 is with the Authority for the final review. Nothing to do right now - we’ll email you if a document needs replacing.',
                        cta: [this.btn('a', 'View submitted application', { act: 'nav', view: 'application', icon: 'eye' })] }
                    : { tone: 'info', icon: 'eye', title: 'We’re reviewing Stage 1', text: 'The Authority is approving your name and verifying your officers, shareholders and beneficial owners. Most reviews finish within 3 working days.',
                        cta: [this.btn('a', 'View submitted application', { act: 'nav', view: 'application', icon: 'eye' })] };
                break;
            case 'Returned for correction':
                h = { tone: 'warning', icon: 'flag', title: c.items.length + ' item' + (c.items.length > 1 ? 's' : '') + ' need' + (c.items.length > 1 ? '' : 's') + ' correcting · Stage ' + this.corrStage, text: c.summary,
                    meta: [{ pre: 'Returned ', value: fmtDate(c.returnedOn) }, { pre: 'Resubmit by ', value: fmtDate(c.dueBy), strong: true }],
                    cta: [this.btn('a', this.hasCorrDraft ? 'Continue corrections' : 'Start corrections', { variant: 'btn-primary btn-lg', act: 'nav', view: 'application', icon: 'edit' })] };
                break;
            case 'Returned for payment': {
                const tot = invoiceTotal(p);
                h = { tone: 'warning', icon: 'receipt', title: 'Additional payment of ' + money(tot.total) + ' is due', text: p.reason,
                    meta: [{ pre: 'Invoice ', value: p.invoice, mono: true }, { pre: 'Pay by ', value: fmtDate(p.dueBy), strong: true }],
                    cta: [this.btn('a', 'Review & pay ' + money(tot.total), { variant: 'btn-primary btn-lg', act: 'pay', icon: 'credit-card' }),
                        this.btn('b', 'View submitted application', { act: 'nav', view: 'application', icon: 'eye' })] };
                break;
            }
            case 'Payment under verification': {
                const t = app.transfer;
                h = { tone: 'info', icon: 'bank', title: 'We’re verifying your bank transfer', text: 'Transfers usually take 1–2 working days to reach us. Review continues automatically once it’s matched - nothing else to do.',
                    meta: t ? [{ pre: 'Transferred ', value: fmtDate(t.date) }, { pre: '', value: money(t.amount) }, { pre: 'Ref ', value: t.ref, mono: true }] : [],
                    cta: [this.btn('a', 'View payment', { act: 'paystatus', icon: 'receipt' }), this.btn('b', 'View submitted application', { act: 'nav', view: 'application', icon: 'eye' })] };
                break;
            }
            default:
                h = { tone: 'success', icon: 'check-circle', title: 'Your company is registered', text: 'Welcome aboard. Your licence and certificates are ready to download below.',
                    cta: [this.btn('a', 'Download licence', { variant: 'btn-primary btn-lg', act: 'download', name: 'Business Licence ' + licenceNo(this.app), icon: 'download' })] };
        }
        h.meta = (h.meta || []).map((m, i) => Object.assign({ key: 'm' + i }, m));
        h.cta = h.cta || [];
        return Object.assign(h, { cls: 'onb-hero is-' + h.tone, hasMeta: h.meta.length > 0, hasCta: h.cta.length > 0 });
    }
    @api hasS2Draft = false;

    /** A branch takes its parent's name - no name approval */
    get needsNames() { const e = (this.appData || {}).entity; return !e || NAME_APPROVAL.appliesTo.indexOf(e) > -1; }
    get draftText() {
        const names = !this.needsNames ? 'Your branch uses the parent company’s name.' : 'Your proposed names are approved with Stage 1 - no separate name request.';
        return 'Your progress is saved. Complete your company details, officers, shareholders and beneficial owners, then pay the NER fee and submit Stage 1. ' + names + ' Documents come in Stage 2, after approval.';
    }
    /* Requests linked to the application: the optional Document Notarization sub-service (Stage 2).
       The approved, reserved name is shown with Stage 1 (no separate name request). */
    get linked() {
        const n = this.app.notarization, a = this.app.nameApproval, rows = [];
        if (a && a.status === 'Approved' && a.approved) rows.push({ key: 'na', icon: 'building', title: 'Approved name', status: 'Approved & reserved', ref: a.reservationNo, aria: 'Approved name ' + a.approved.en, noLink: true,
            sub: a.approved.en + ' · reserved until ' + fmtDate(a.reservedUntil) });
        if (n && n.status !== 'Cancelled') rows.push({ key: 'ntr', icon: 'file-check', title: 'Document Notarization', status: n.status, ref: n.id, aria: 'Document Notarization ' + n.id + '. Go to Document Generation',
            sub: n.status === 'Completed' ? (n.docs || []).length + ' notarised documents added to your application' + (n.closedOn ? ' on ' + fmtDate(n.closedOn) : '') + '.' : 'Stage 2 cannot be submitted until this request is completed or cancelled.' });
        return rows;
    }
    get hasLinked() { return this.linked.length > 0; }
    get stages() {
        const st = this.status, cur = stageIndex(st, this.stage), done = st === 'Licence issued';
        const flag = st === 'Returned for correction' ? 'Returned to you' : st === 'Returned for payment' ? 'Payment due' : st === 'Payment under verification' ? 'Verifying' : st === STAGE2_OPEN ? 'Action needed' : '';
        return STAGES.map((s, i) => {
            const state = done || i < cur ? 'done' : i === cur ? (flag ? 'flag' : 'current') : 'todo';
            return { key: 's' + i, label: s.label, stage: s.stage, cls: 'onb-track__item is-' + state, done: state === 'done', mark: state === 'flag' ? '!' : String(i + 1),
                current: i === cur && !done ? 'step' : null, note: i === cur && flag ? flag : i === cur && !done ? 'You are here' : '' };
        });
    }

    get fixes() {
        const c = this.app.correction, byStep = {};
        if (!c) return [];
        c.items.forEach((it) => { (byStep[it.step] = byStep[it.step] || []).push(it); });
        return DEFINITION.steps.filter((s) => byStep[s.key]).map((s) => ({
            key: s.key, title: s.title, icon: s.type === 'documents' || s.type === 'doc-generation' ? 'file-text' : s.type === 'officers' || s.type === 'share-capital' ? 'users' : 'edit',
            items: byStep[s.key].map((it) => Object.assign({}, it, { who: it.record ? it.record.name : '' }))
        }));
    }
    get licenceDocs() { return LICENCE_DOCS.map((d) => ({ key: d, name: d })); }
    get path() { return resolve(DEFINITION, this.appData || {}); }
    get pathSub() { return 'Stage 1 · ' + this.path.steps.length + ' steps for a ' + (this.appData.legalEntity || 'company') + ' · save and come back any time'; }
    get pathList() { return this.path.steps.map((s, i) => ({ key: s.key, n: i + 1, title: s.title, desc: s.desc })); }
    get stage2Info() { return STAGE_INFO[2]; }
    get stage2List() { return resolve(DEFINITION, this.appData || {}, { stage2: true }).steps.filter(isStage2).map((s) => ({ key: s.key, title: s.title, desc: s.desc })); }
    get whatNext() { return (WHAT_NEXT[this.stage] || WHAT_NEXT[1]).map((n, i) => ({ ...n, key: 'n' + i, cls: 'onb-next__item ' + n.state, sr: 'Step ' + (i + 1) + ': ' })); }
    get nextSub() { return this.stage === 2 ? 'Final review usually takes 2 working days. We’ll email you at each step.' : 'Most reviews finish within 3 working days. We’ll email you at each step.'; }
    histOpen = {}; // history entry key → details shown
    get history() {
        const log = this.app.corrections || [], all = this.app.history || [];
        return all.slice().reverse().map((x, i) => {
            const key = 'h' + (all.length - 1 - i), r = x.round ? log.filter((y) => y.no === x.round)[0] : null;
            const detail = r ? this.roundDetail(r, x.phase) : null, open = !!(detail && this.histOpen[key]);
            return {
                key, title: x.title, text: x.text, icon: x.icon || 'clock', cls: x.who === 'You' ? 'is-you' : '', meta: fmtDate(x.at) + ' · ' + x.who,
                detail, open, expanded: String(open), detailId: 'hd-' + key,
                toggleLabel: (open ? 'Hide ' : 'View ') + (x.phase === 'returned' ? 'requested items' : 'changes'), toggleIcon: open ? 'chevron-down' : 'chevron-right'
            };
        });
    }
    /* One round of the correction log: what the Authority asked for, or what the applicant changed */
    roundDetail(r, phase) {
        const asked = phase === 'returned' || r.status !== 'resubmitted';
        return (r.items || []).map((it) => {
            const outcome = asked ? '' : it.outcome === 'changed' ? 'Changed' : it.outcome === 'note' ? 'No change · note added' : 'No change';
            return {
                key: r.no + '-' + it.id, title: it.title, where: it.stepTitle || (DEFINITION.steps.filter((st) => st.key === it.step)[0] || {}).title || '', comment: asked ? it.comment : '',
                outcome, outcomeCls: 'badge badge--' + (it.outcome === 'changed' ? 'success' : it.outcome === 'note' ? 'info' : 'neutral'),
                changes: asked ? [] : (it.changes || []).map((c, i) => ({ key: r.no + '-' + it.id + '-' + i, who: c.who ? c.who + ' · ' : '', label: c.label, from: c.from, to: c.to, hasDiff: !!(c.from || c.to), isFile: c.kind === 'file' })),
                note: asked ? '' : it.note
            };
        });
    }
    toggleHist(e) { const k = e.currentTarget.dataset.key; this.histOpen = Object.assign({}, this.histOpen, { [k]: !this.histOpen[k] }); }
    get hasHistory() { return this.history.length > 0; }

    // History shows the 5 most recent entries at a glance; older ones scroll. Entries vary in height
    // (optional note text), so the cap is measured from the rendered 5th entry rather than fixed in CSS.
    renderedCallback() {
        const list = this.template.querySelector('.onb-timeline--scroll');
        if (!list) return;
        const items = list.querySelectorAll(':scope > li');
        if (items.length <= 5) { list.style.maxHeight = ''; return; }
        const fifth = items[4];
        list.style.maxHeight = (fifth.offsetTop - items[0].offsetTop + fifth.offsetHeight) + 'px';
    }

    goLinked(e) { e.preventDefault(); const k = e.currentTarget.dataset.key; if (k === 'na') fire(this, 'nav', { view: 'application' }); else fire(this, 'lr-goto', { key: k }); }
    handleAct(e) {
        e.preventDefault();
        const ds = e.currentTarget.dataset;
        if (ds.act === 'nav') fire(this, 'nav', { view: ds.view });
        else fire(this, ds.act, { name: ds.name });
    }
}
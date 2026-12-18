import { LightningElement, api } from 'lwc';
import { SERVICE, DEFINITION, PRICING } from 'c/onbServiceConfig';
import { GUIDELINES, GUIDELINES_NOTE } from 'c/onbContentConfig';
import TERMS, { clauses, plainText, DISCLAIMER } from 'c/onbLegalTerms';
import { reason, invoiceTotal, isStage2 } from 'c/onbRules';
import { fire, toast, fmtDate, fmtMoney, money, download } from 'c/onbUtils';

/**
 * c-onb-service-details - everything about the onboarding service on one page
 * (prototype js/pages/service.js). The call to action follows the application's status.
 * @api app · fires onbaction: nav {view}, pay, ask
 */
export default class OnbServiceDetails extends LightningElement {
    @api app = {};

    service = SERVICE;
    pricing = PRICING;
    terms = TERMS;
    disclaimer = DISCLAIMER;
    guidelinesNote = GUIDELINES_NOTE;
    open = { 'g-names': true };
    crumbs = [{ label: 'My application', view: 'home' }, { label: 'Service details' }];

    // Stage 1 = the application form; Stage 2 steps (documents) are requested by the Authority later
    get stepCount() { return DEFINITION.steps.filter((st) => !isStage2(st)).length; }
    get steps() { return DEFINITION.steps.filter((st) => !isStage2(st)).map((st) => ({ key: st.key, title: st.title, desc: st.desc, assumed: st.assumed, cond: st.when ? reason(st.when) : '' })); }
    get docs() {
        const out = [];
        DEFINITION.steps.forEach((st) => (st.uploads || []).forEach((u) => out.push({ key: st.key + u.key, label: u.label, optional: !u.required, description: u.description, cond: u.when ? reason(u.when) : '' })));
        return out;
    }
    get feeRows() {
        const P = PRICING, rows = [];
        rows.push({ key: 'n', label: P.nerLabel, note: 'Paid on submission', amount: fmtMoney(P.nerFee) });
        rows.push({ key: 'a', label: 'Each business activity beyond ' + P.includedActivities, note: 'The first ' + P.includedActivities + ' activities are included', amount: fmtMoney(P.extraActivity) });
        Object.keys(P.licence).forEach((k) => rows.push({ key: 'l' + k, label: P.licenceLabel[k] + (k.startsWith('branch') ? (k === 'branch-uae' ? ' (UAE parent)' : ' (foreign parent)') : ''),
            note: fmtMoney(P.licence[k]) + ' - waived for the first year', amount: 'Waived' }));
        return rows;
    }
    get vatPct() { return Math.round(PRICING.vatRate * 100) + '%'; }
    get feeFootnote() { return (PRICING.vatRate ? 'VAT of ' + this.vatPct + ' applies. ' : '') + 'No other fees are charged on submission. Your exact total is calculated from your answers on the Payment step.'; }
    get beforeYouStart() { return SERVICE.beforeYouStart.map((t, i) => ({ key: 'b' + i, text: t })); }
    get guideGroups() {
        return GUIDELINES.map((g) => {
            const key = 'g-' + g.key, isOpen = !!this.open[key];
            return { key, title: g.title, icon: g.icon, count: g.items.length, open: isOpen, expanded: String(isOpen), items: g.items.map((t, i) => ({ key: key + i, text: t })) };
        });
    }
    get clauses() { return clauses().map((c) => ({ ...c, open: !!this.open[c.key], expanded: String(!!this.open[c.key]) })); }
    get termsMeta() { return TERMS.title + ' · Version ' + TERMS.version + ' · Effective ' + fmtDate(TERMS.effective); }

    get aside() {
        const app = this.app, st = app.status;
        if (st === 'Draft') return { title: 'Ready to continue?', text: 'Your progress is saved each time you continue, so you can come back later.', label: 'Continue application', act: 'application', btnCls: 'btn btn-primary btn-lg btn-block', after: true };
        if (st === 'Documents required') return { title: 'Stage 2 · Documents', text: 'Stage 1 is approved. Generate, sign, notarise and upload your documents, then submit Stage 2.', label: 'Go to Stage 2', act: 'application', icon: 'upload', btnCls: 'btn btn-primary btn-lg btn-block' };
        if (st === 'Returned for correction') return { title: 'Corrections requested', text: app.correction.items.length + ' items need correcting. Only those items are open.', label: 'Correct application', act: 'application', icon: 'edit', btnCls: 'btn btn-primary btn-lg btn-block' };
        if (st === 'Returned for payment') return { title: 'Payment due', text: money(invoiceTotal(app.payment).total) + ' is due by ' + fmtDate(app.payment.dueBy) + '.', label: 'Review & pay', act: 'pay', icon: 'credit-card', btnCls: 'btn btn-primary btn-lg btn-block' };
        return { title: 'Your application', badgeOnly: true, label: 'View application', act: 'application', icon: 'eye', btnCls: 'btn btn-secondary btn-block' };
    }

    toggleAcc(e) {
        const k = e.currentTarget.dataset.acc;
        this.open = { ...this.open, [k]: !this.open[k] };
    }
    scrollTo(e) {
        const el = this.template.querySelector('[data-anchor="' + e.currentTarget.dataset.anchor + '"]');
        if (el && el.tagName === 'SECTION') el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    handleCta(e) {
        const act = e.currentTarget.dataset.act;
        if (act === 'pay') fire(this, 'pay'); else fire(this, 'nav', { view: act });
    }
    handleAsk() { fire(this, 'ask'); }
    downloadTerms() { download(SERVICE.key + '_Terms_and_Conditions.txt', plainText(fmtDate)); toast(this, 'Terms downloaded'); }
}
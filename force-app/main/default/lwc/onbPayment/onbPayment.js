import { LightningElement, api } from 'lwc';
import { USER } from 'c/onbDummyData';
import { invoiceTotal } from 'c/onbRules';
import { fire, toast, money, fmtDate, download, focusKey } from 'c/onbUtils';

/**
 * c-onb-payment - "Returned for payment" (prototype js/pages/payment.js).
 *   Card          → simulated payment gateway (success / failure) - no card data is collected
 *   Bank transfer → bank details + proof of transfer → "Payment under verification"
 * @api app   application record (payment, transfer, status)
 * @api mode  'page' | 'modal' (pay from the home screen) | 'status' (read-only verification summary)
 * fires onbaction: pay-card {receipt, amount}, pay-transfer {transfer}, pay-close, nav {view}, ask
 */
export default class OnbPayment extends LightningElement {
    @api app = {};
    @api mode = 'page';
    @api user; // the signed-in applicant (sample user when absent)

    method = 'card';
    failed = false;
    gateway = false;
    paying = false;
    receivedModal = false;
    receipt = '';
    done = null;       // page: local "payment received" state
    justSent = false;
    modalOpen = true;
    email = USER.email;
    connectedCallback() { if (this.user && this.user.email) this.email = this.user.email; }
    crumbs = [{ label: 'My application', view: 'home' }, { label: 'Payment' }];

    get p() { return this.app.payment || { lines: [], bank: {} }; }
    get isPage() { return this.mode === 'page'; }
    get isStatus() { return this.mode === 'status'; }
    get showPayModal() { return this.mode === 'modal' && this.modalOpen; }
    get isCard() { return this.method === 'card'; }
    get totals() { const t = invoiceTotal(this.p); return { net: money(t.net), vat: money(t.vat), total: money(t.total), raw: t.total }; }
    get total() { return this.totals.total; }
    get hasVat() { return !!this.p.vatRate; }
    get vatLabel() { return 'VAT ' + Math.round((this.p.vatRate || 0) * 100) + '%'; }
    get raisedOn() { return fmtDate(this.p.raisedOn); }
    get dueBy() { return fmtDate(this.p.dueBy); }
    get payBtnCls() { return 'btn btn-primary btn-lg' + (this.paying ? ' is-loading' : ''); }
    get payBlockCls() { return 'btn btn-primary btn-block' + (this.paying ? ' is-loading' : ''); }
    get methods() {
        return [{ v: 'card', icon: 'credit-card', title: 'Card', desc: 'Instant. Visa, Mastercard or Apple Pay on the secure payment gateway.' },
            { v: 'bank', icon: 'bank', title: 'Bank transfer', desc: 'Takes 1–2 working days to verify. Upload your transfer receipt here.' }].map((m) => ({ ...m, checked: m.v === this.method, cls: 'choice onb-method' + (m.v === this.method ? ' is-checked' : '') }));
    }
    get modalTitle() { return 'Pay ' + this.total; }
    get modalSubtitle() { return 'Invoice ' + this.p.invoice + ' · pay by ' + this.dueBy; }
    get modalActions() {
        return [{ key: 'cancel', label: 'Cancel', close: true },
            this.isCard ? { key: 'pay', label: 'Pay ' + this.total + ' securely', variant: 'primary', icon: 'lock', loading: this.paying } : { key: 'pay', label: 'Submit transfer details', variant: 'primary', icon: 'send' }];
    }
    get gatewayActions() { return [{ key: 'fail', label: 'Simulate failed payment', variant: 'secondary' }, { key: 'ok', label: 'Simulate successful payment', variant: 'primary' }]; }
    get receivedActions() { return [{ key: 'receipt', label: 'Download receipt', variant: 'secondary' }, { key: 'done', label: 'Done', variant: 'primary', close: true }]; }
    get statusSubtitle() { return 'Invoice ' + this.p.invoice; }

    /* ---------------- page views ---------------- */
    get view() {
        const st = this.app.status;
        if (this.done) return { done: true, pageTitle: 'Payment received', pageDesc: '', icon: 'check', checkCls: 'confirm__check', title: 'Thank you - ' + this.done.amount + ' received',
            text: 'Receipt ' + this.done.receipt + ' has been emailed to ' + this.email + ' (simulated). Your application is back under review - nothing else to do.', receipt: true };
        if (st === 'Payment under verification' && this.app.payment) return { done: true, pageTitle: 'Payment under verification', pageDesc: 'Invoice ' + this.p.invoice,
            icon: this.justSent ? 'check' : 'clock', checkCls: 'confirm__check' + (this.justSent ? '' : ' is-wait'), title: this.justSent ? 'Transfer details received' : 'We’re verifying your transfer',
            text: 'Bank transfers usually take 1–2 working days to reach us. Once matched, your application continues automatically and we’ll email you.', showApp: true, transfer: true };
        if (!this.app.payment || st !== 'Returned for payment') return { done: true, pageTitle: 'Payment', pageDesc: '', icon: 'check', checkCls: 'confirm__check', title: 'Nothing to pay right now',
            text: this.app.payment && this.app.payment.paidOn ? 'Invoice ' + this.p.invoice + ' was paid on ' + fmtDate(this.app.payment.paidOn) + '.' : 'If an extra payment is ever needed, it will appear on your application page.' };
        return { done: false };
    }
    get transferRows() {
        const t = this.app.transfer || {};
        return [{ key: 'a', label: 'Amount', value: money(t.amount || this.totals.raw) }, { key: 'd', label: 'Transfer date', value: fmtDate(t.date) },
            { key: 'r', label: 'Bank reference', value: t.ref || '—', cls: 'mono' }, { key: 'f', label: 'Receipt', value: t.file || '—' }, { key: 't', label: 'Invoice total', value: this.total }];
    }
    get mismatch() { const t = this.app.transfer || {}; return t.amount && Math.abs(t.amount - this.totals.raw) > 0.009 ? money(Math.abs(this.totals.raw - t.amount)) : ''; }

    /* ---------------- events ---------------- */
    setMethod(e) { this.method = e.target.value; this.failed = false; }
    nav(e) { fire(this, 'nav', { view: e.currentTarget.dataset.view }); }
    ask(e) { if (e) e.preventDefault(); fire(this, 'ask'); }
    close() { this.modalOpen = false; fire(this, 'pay-close'); }
    scrollProof() { focusKey('bank-proof', { block: 'start' }); }
    downloadInvoice() {
        const p = this.p, b = p.bank, t = invoiceTotal(p);
        download(p.invoice + '.txt', 'Invoice ' + p.invoice + '\nApplication ' + this.app.srNo + '\n\n' + p.lines.map((l) => l.category + ' - ' + l.label + ': AED ' + l.amount).join('\n') +
            '\nVAT: AED ' + t.vat + '\nTotal: AED ' + t.total + '\n\nPay to: ' + b.beneficiary + ', ' + b.bank + '\nIBAN ' + b.iban + ' · SWIFT ' + b.swift + '\nReference: ' + p.invoice);
        toast(this, 'Downloaded', p.invoice);
    }
    downloadReceipt() {
        const r = this.receipt || (this.done && this.done.receipt);
        download(r + '.txt', 'Receipt ' + r + '\nInvoice ' + this.p.invoice + '\nAmount ' + this.total + '\n\n(Demonstration receipt - no payment was taken.)');
        toast(this, 'Receipt downloaded');
    }

    /* card: simulated gateway round trip */
    payCard() {
        this.paying = true;
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        setTimeout(() => { this.paying = false; this.gateway = true; }, 700);
    }
    modalPrimary() {
        if (this.isCard) { this.payCard(); return; }
        if (this.refs.bankModal) this.refs.bankModal.submit();
    }
    closeGateway() { this.gateway = false; }
    gatewayResult(e) {
        this.gateway = false;
        if (e.detail.key === 'fail') { this.failed = true; try { window.scrollTo(0, 0); } catch (err) { /* ignore */ } return; }
        const rcpt = 'RCP-' + String(Math.floor(100000 + Math.random() * 899999));
        this.receipt = rcpt;
        this.failed = false;
        fire(this, 'pay-card', { receipt: rcpt, amount: this.totals.raw });
        toast(this, 'Payment received', 'Application ' + this.app.srNo + ' is back under review.');
        if (this.mode === 'modal') { this.modalOpen = false; this.receivedModal = true; }
        else this.done = { receipt: rcpt, amount: this.total };
    }
    finish() { this.receivedModal = false; fire(this, 'pay-close'); }
    handleTransfer(e) {
        const tr = e.detail.transfer;
        fire(this, 'pay-transfer', { transfer: tr });
        toast(this, 'Transfer details sent', 'We’ll confirm once the payment reaches us.');
        if (this.mode === 'modal') this.close();
        else this.justSent = true;
    }
}
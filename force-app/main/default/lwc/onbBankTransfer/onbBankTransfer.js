import { LightningElement, api } from 'lwc';
import { todayIso } from 'c/onbDummyData';
import { invoiceTotal } from 'c/onbRules';
import { validateFields } from 'c/onbEngine';
import { toast, money, copyText, download, focusKey, registerFocusTargets } from 'c/onbUtils';

const FIELDS = [
    { name: 'date', label: 'Transfer date', type: 'date', required: true, maxToday: true },
    { name: 'amount', label: 'Amount transferred (AED)', type: 'number', required: true, min: 0 },
    { name: 'ref', label: 'Bank transaction reference', type: 'text', required: true, span: 2, placeholder: 'As shown on your bank receipt, e.g. FT26334ABCD' }
];

/**
 * c-onb-bank-transfer (prototype bankBody / submitTransfer). Proof of transfer → "Payment under verification".
 * @api payment, showSubmit · @api submit() validates and fires submittransfer { transfer }
 */
export default class OnbBankTransfer extends LightningElement {
    @api payment = { lines: [], bank: {} };
    @api showSubmit = false;

    vals = {};
    proof = [];
    showErrors = false;
    proofDoc = { key: 'proof', label: 'Transfer receipt', description: 'Bank receipt or SWIFT copy showing the amount and reference. PDF, PNG or JPG up to 5 MB.', required: true };

    connectedCallback() { this.vals = { date: todayIso(), amount: invoiceTotal(this.payment).total.toFixed(2), ref: '' }; }
    renderedCallback() { registerFocusTargets(this.template); }

    get totalNum() { return invoiceTotal(this.payment).total; }
    get total() { return money(this.totalNum); }
    get bankRows() {
        const b = this.payment.bank || {};
        return [['Beneficiary', b.beneficiary], ['Bank', b.bank], ['IBAN', b.iban, 1], ['SWIFT / BIC', b.swift, 1], ['Amount', this.totalNum.toFixed(2) + ' ' + b.currency, 1], ['Payment reference', this.payment.invoice, 1]]
            .map((r) => ({ key: r[0], label: r[0], value: r[1], cls: r[2] ? 'mono' : '', copyLabel: 'Copy ' + r[0] }));
    }
    get errors() { return this.showErrors ? validateFields(FIELDS, this.vals) : {}; }
    get fields() { const e = this.errors; return FIELDS.map((f) => ({ key: f.name, field: f, error: e[f.name] || '' })); }

    handleInner(e) {
        const d = e.detail || {};
        if (d.act === 'value') { e.stopPropagation(); this.vals = { ...this.vals, [d.name]: d.value }; }
        if (d.act === 'files') { e.stopPropagation(); this.proof = d.files; }
    }
    prevent(e) { e.preventDefault(); }
    copy(e) { const v = e.currentTarget.dataset.copy; copyText(v); toast(this, 'Copied', v); }
    downloadDetails() {
        const p = this.payment, b = p.bank, t = invoiceTotal(p);
        download(p.invoice + '.txt', 'Invoice ' + p.invoice + '\n\n' + p.lines.map((l) => l.category + ' - ' + l.label + ': AED ' + l.amount).join('\n') +
            '\nVAT: AED ' + t.vat + '\nTotal: AED ' + t.total + '\n\nPay to: ' + b.beneficiary + ', ' + b.bank + '\nIBAN ' + b.iban + ' · SWIFT ' + b.swift + '\nReference: ' + p.invoice);
        toast(this, 'Downloaded', p.invoice);
    }

    @api
    submit() {
        const errs = validateFields(FIELDS, this.vals);
        const bad = FIELDS.find((f) => errs[f.name]);
        if (bad || !this.proof.length) {
            this.showErrors = true;
            focusKey(bad ? 'bt-' + bad.name : 'up-proof');
            toast(this, 'Complete the transfer details', 'Date, amount, reference and the transfer receipt are required.', 'error');
            return null;
        }
        const tr = { date: this.vals.date, amount: parseFloat(this.vals.amount), ref: String(this.vals.ref).trim(), file: this.proof[0].name };
        this.dispatchEvent(new CustomEvent('submittransfer', { detail: { transfer: tr } }));
        return tr;
    }
}
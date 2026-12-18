import { LightningElement, api } from 'lwc';
import { invoiceTotal } from 'c/onbRules';
import { money } from 'c/onbUtils';

/** c-onb-charge-lines - invoice lines (fines, extra activities, Stage 2 charges) + totals. @api payment, @api spaced */
export default class OnbChargeLines extends LightningElement {
    @api payment;
    @api spaced = false;

    get listStyle() { return this.spaced ? 'margin-top:16px' : ''; }
    get lines() {
        return ((this.payment && this.payment.lines) || []).map((l) => ({
            ...l, amountLabel: money(l.amount), catCls: 'onb-line__cat cat-' + l.category.toLowerCase().replace(/\W+/g, '-')
        }));
    }
    get totals() {
        const t = invoiceTotal(this.payment || { lines: [] });
        return { net: money(t.net), vat: money(t.vat), total: money(t.total) };
    }
    get hasVat() { return !!(this.payment && this.payment.vatRate); }
    get vatLabel() { return 'VAT ' + Math.round(((this.payment && this.payment.vatRate) || 0) * 100) + '%'; }
}
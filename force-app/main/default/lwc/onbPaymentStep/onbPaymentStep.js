import { LightningElement, api } from 'lwc';
import { PAYMENT_FIELD, PRICING } from 'c/onbServiceConfig';
import { INFO } from 'c/onbContentConfig';

/** c-onb-payment-step (prototype renderPayment). @api fees (calculated), values, error, readOnly
 *  Stage 1 fees only: NER fee + activities beyond the included 5. The licence fee is listed but waived (year 1). */
export default class OnbPaymentStep extends LightningElement {
    @api fees = { lines: [] };
    @api values = {};
    @api error = '';
    @api readOnly = false;

    payField = PAYMENT_FIELD;
    payFields = [PAYMENT_FIELD];
    get note() { return PRICING.note + ' ' + INFO.feesIllustrative; }
    gatewayNote = INFO.paymentGateway;

    get waiverText() { return INFO.licenceWaived.replace('{amount}', (this.fees && this.fees.waivedLabel) || ''); }
}

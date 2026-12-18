import { LightningElement, api } from 'lwc';
import TERMS from 'c/onbLegalTerms';
import { INFO } from 'c/onbContentConfig';
import { fire, fmtDate, registerFocusTargets } from 'c/onbUtils';

/**
 * c-onb-review - Review & Declaration (prototype renderReview).
 * @api blocks [{ key, index, title, ok, warning, step }], tally, rows, values, shares, ubo, generatedCount, readOnly, showErrors
 * fires onbaction: edit-step {index}, value {name, value}
 */
export default class OnbReview extends LightningElement {
    @api blocks = [];
    @api tally = { open: [] };
    @api rows = [];
    @api values = {};
    @api shares;
    @api ubo;
    @api generatedCount = 0;
    @api readOnly = false;
    @api showErrors = false;

    declarationText = INFO.declaration;
    termsTitle = TERMS.title;
    get termsVersion() { return 'Version ' + TERMS.version + ', effective ' + fmtDate(TERMS.effective); }

    renderedCallback() { registerFocusTargets(this.template); }
    get editable() { return !this.readOnly; }
    get openCount() { return ((this.tally || {}).open || []).length; }
    get checklistDesc() { return this.openCount ? 'Every step must be completed before you can submit. Open steps are listed below.' : 'All steps are complete - confirm the declaration and continue to payment.'; }
    get checklistBadgeCls() { return 'badge ' + (this.openCount ? 'badge--warning' : 'badge--success'); }
    get checklistBadge() { return this.openCount ? this.openCount + ' open' : 'Ready'; }
    get termsError() { return this.showErrors && !(this.values || {}).termsAccepted; }
    get declError() { return this.showErrors && !(this.values || {}).declaration; }
    get termsCls() { return 'field' + (this.termsError ? ' has-error' : ''); }
    get declCls() { return 'field' + (this.declError ? ' has-error' : ''); }

    handleEdit(e) { fire(this, 'edit-step', { index: parseInt(e.currentTarget.dataset.index, 10) }); }
    handleCheck(e) { fire(this, 'value', { name: e.target.dataset.name, value: e.target.checked }); }
}
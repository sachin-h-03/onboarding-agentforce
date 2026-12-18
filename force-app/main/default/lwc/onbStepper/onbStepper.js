import { LightningElement, api } from 'lwc';
import { fire } from 'c/onbUtils';

/**
 * c-onb-stepper (prototype renderStepper). Vertical stepper, or the compact mobile progress ring.
 * @api vm from c/onbViewModels.stepperVm, compact (boolean),
 *      hideIdentity (boolean) - leave out the service name, request number and status (Lightning record page: they are in the highlights panel)
 * fires onbaction: goto {index}, checklist, sheet, view-full
 */
export default class OnbStepper extends LightningElement {
    @api vm = { items: [], compact: {} };
    @api compact = false;
    @api hideIdentity = false;
    get showIdentity() { return !this.hideIdentity; }

    /* keep the current step visible inside the stepper's own scroll area (never scroll the page) */
    renderedCallback() {
        if (this.compact) return;
        const list = this.refs.list;
        if (!list) return;
        const cur = list.querySelector('.is-current');
        if (!cur) return;
        const pad = 12, lr = list.getBoundingClientRect(), cr = cur.getBoundingClientRect();
        if (cr.top < lr.top + pad) list.scrollTop -= lr.top + pad - cr.top;
        else if (cr.bottom > lr.bottom - pad) list.scrollTop += cr.bottom - (lr.bottom - pad);
    }
    handleGoto(e) { fire(this, 'goto', { index: parseInt(e.currentTarget.dataset.index, 10) }); }
    openChecklist() { fire(this, 'checklist'); }
    openSheet() { fire(this, 'sheet'); }
    viewFull(e) { e.preventDefault(); fire(this, 'view-full'); }
    /* corrections */
    setView(e) { fire(this, 'corr-view', { value: e.currentTarget.dataset.value }); }

}
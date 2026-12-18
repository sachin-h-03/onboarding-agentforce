import { LightningElement, api } from 'lwc';
import { fire } from 'c/onbUtils';

/**
 * c-onb-corr-summary - corrections summary shown on the right in correction mode.
 * @api vm  stepperVm(j).corrSummary { done, pending, allDone, doneText, pendingText, title, items[], open }
 * fires onbaction: corr-goto { index, target }, corr-summary { open }
 */
export default class OnbCorrSummary extends LightningElement {
    @api vm;

    get pct() { const v = this.vm || {}, t = (v.done || 0) + (v.pending || 0); return t ? Math.round(((v.done || 0) / t) * 100) : 0; }
    get barStyle() { return 'width:' + this.pct + '%'; }
    get total() { const v = this.vm || {}; return (v.done || 0) + (v.pending || 0); }
    get cardCls() { return 'cx-panel' + (this.vm && this.vm.allDone ? ' is-done' : ''); }

    gotoItem(e) { const ds = e.currentTarget.dataset; fire(this, 'corr-goto', { index: parseInt(ds.index, 10), target: ds.target }); }
    toggle(e) { fire(this, 'corr-summary', { open: e.currentTarget.open }); }
}

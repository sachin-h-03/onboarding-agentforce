import { LightningElement, api } from 'lwc';
import { fire, toast, copyText } from 'c/onbUtils';

/**
 * c-onb-request-panel - one linked request (name approval / Document Notarization) in a side panel:
 * what it means for the application, its timeline, what it covers and the actions - without leaving the step.
 * @api vm  view-model from Journey.requestPanelVm(key)
 * fires onbaction: lr-close · <vm.primary.act> · ntr-cancel · na-simulate / ntr-simulate (demonstration)
 */
export default class OnbRequestPanel extends LightningElement {
    @api vm = {};
    confirmCancel = false;

    get actions() {
        const out = [{ key: 'close', label: 'Close', variant: 'ghost', close: true }];
        if (this.vm.cancel && !this.confirmCancel) out.push({ key: 'cancel', label: 'Cancel request', variant: 'danger-ghost', icon: 'x' });
        if (this.vm.primary) out.push({ key: 'primary', label: this.vm.primary.label, icon: this.vm.primary.icon, variant: this.vm.primary.secondary ? 'secondary' : 'primary' });
        return out;
    }
    close() { this.confirmCancel = false; fire(this, 'lr-close'); }
    handleAction(e) {
        const k = e.detail.key;
        if (k === 'primary') fire(this, this.vm.primary.act);
        else if (k === 'cancel') this.confirmCancel = true;
    }
    copyRef() { copyText(this.vm.ref); toast(this, 'Request number copied', this.vm.ref); }
    goWhere() { fire(this, this.vm.goAct); }
    keepRequest() { this.confirmCancel = false; }
    doCancel() { this.confirmCancel = false; fire(this, 'ntr-cancel'); }
    handleDemo(e) {
        const x = (this.vm.demo || []).find((d) => d.key === e.currentTarget.dataset.key);
        if (x) fire(this, x.act, { decision: x.decision, which: x.which, to: x.to });
    }
}

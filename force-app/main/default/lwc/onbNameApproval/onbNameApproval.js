import { LightningElement, api } from 'lwc';
import { fire, registerFocusTargets } from 'c/onbUtils';

/**
 * c-onb-name-approval - proposed names → Authority approval and reservation (draft only).
 * Shows where the names are (not submitted · awaiting approval · correction needed · approved & reserved),
 * why the name fields are read-only, and the one action available (submit / resubmit).
 * @api vm  view-model from Journey.nameApprovalVm()
 * fires onbaction: na-submit · na-simulate { decision: 'approve'|'reject', which } (demonstration) · focus { target }
 */
export default class OnbNameApproval extends LightningElement {
    @api vm = {};
    renderedCallback() { registerFocusTargets(this.template); }
    get submitCls() { return 'btn btn-primary'; }
    get submitDisabled() { return !this.vm.canSubmit; }
    handleSubmit() { fire(this, 'na-submit'); }
    viewDetails() { fire(this, 'lr-view', { key: 'na' }); }
    handleFocus(e) { e.preventDefault(); fire(this, 'focus', { target: e.currentTarget.dataset.target }); }
    handleApprove(e) { fire(this, 'na-simulate', { decision: 'approve', which: e.currentTarget.dataset.which }); }
    handleReject() { fire(this, 'na-simulate', { decision: 'reject' }); }
}

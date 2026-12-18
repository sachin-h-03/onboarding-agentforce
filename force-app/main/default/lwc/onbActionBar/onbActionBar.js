import { LightningElement, api } from 'lwc';
import { fire } from 'c/onbUtils';

/** c-onb-action-bar (prototype renderActions). @api vm from c/onbViewModels.actionsVm · fires onbaction: back, save, checklist, lr-view {key}, <primaryAct> */
export default class OnbActionBar extends LightningElement {
    @api vm = {};
    get primaryCls() { return 'btn btn-primary' + (this.vm.loading ? ' is-loading' : ''); }
    get busy() { return this.vm.loading ? 'true' : null; }
    back() { fire(this, 'back'); }
    save() { fire(this, 'save'); }
    checklist() { fire(this, 'checklist'); }
    primary() { fire(this, this.vm.primaryAct); }
    viewHold(e) { e.preventDefault(); fire(this, this.vm.hold.act || 'lr-view', { key: this.vm.hold.key }); }
}
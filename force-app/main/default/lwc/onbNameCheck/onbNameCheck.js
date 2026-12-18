import { LightningElement, api } from 'lwc';
import { fire, registerFocusTargets } from 'c/onbUtils';

/**
 * c-onb-name-check - proposed-name status (prototype ncRowHtml). Pseudo API: transliteration + Registry availability.
 * @api vm  view-model from Journey.ncRowVm()
 * fires onbaction: nc-translit {name}, nc-check {name}, nc-use {name, value}
 */
export default class OnbNameCheck extends LightningElement {
    @api vm = {};
    renderedCallback() { registerFocusTargets(this.template); }
    get showSuggestions() { return this.vm.hasSuggestions && !this.vm.locked; }
    get checkCls() { return 'btn btn-secondary btn-sm' + (this.vm.checking ? ' is-loading' : ''); }
    handleTranslit() { fire(this, 'nc-translit', { name: this.vm.name }); }
    handleCheck() { fire(this, 'nc-check', { name: this.vm.name }); }
    handleUse(e) { fire(this, 'nc-use', { name: this.vm.name, value: e.currentTarget.dataset.value }); }
}
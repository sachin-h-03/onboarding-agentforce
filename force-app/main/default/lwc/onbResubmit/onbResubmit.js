import { LightningElement, api } from 'lwc';
import { INFO } from 'c/onbContentConfig';
import { fire, registerFocusTargets } from 'c/onbUtils';

/** c-onb-resubmit (prototype renderResubmit). @api vm from Journey.resubmitVm() · fires onbaction: goto {index}, value {corrDeclaration} */
export default class OnbResubmit extends LightningElement {
    @api vm = { items: [] };
    text = INFO.corrDeclaration;
    renderedCallback() { registerFocusTargets(this.template); }
    get declCls() { return 'field' + (this.vm.declarationError ? ' has-error' : ''); }
    handleGoto(e) { fire(this, 'goto', { index: parseInt(e.currentTarget.dataset.index, 10) }); }
    handleCheck(e) { fire(this, 'value', { name: 'corrDeclaration', value: e.target.checked }); }
}
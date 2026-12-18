import { LightningElement, api } from 'lwc';
import { fire, registerFocusTargets } from 'c/onbUtils';

/**
 * c-onb-step-header (prototype stepHead()).
 * @api vm from c/onbViewModels.stepHeaderVm
 * fires onbaction: clear-review, guidelines {focus}, guide-toggle {key, open}, focus {target}, goto {index}, banner {act}
 */
export default class OnbStepHeader extends LightningElement {
    @api vm = { banners: [] };
    renderedCallback() { registerFocusTargets(this.template); }
    clearReview() { fire(this, 'clear-review'); }
    openGuidelines(e) { fire(this, 'guidelines', { focus: e.currentTarget.dataset.guide }); }
    handleGuideToggle(e) { if (this.vm.guide) fire(this, 'guide-toggle', { key: this.vm.guide.stepKey, open: e.target.open }); }
    handleFocus(e) { e.preventDefault(); fire(this, 'focus', { target: e.currentTarget.dataset.target }); }
    handleGoto(e) { e.preventDefault(); fire(this, 'goto', { index: parseInt(e.currentTarget.dataset.goto, 10) }); }
    handleLink(e) { e.preventDefault(); fire(this, e.currentTarget.dataset.act); }
}
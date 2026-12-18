import { LightningElement, api } from 'lwc';
import { fire, registerFocusTargets } from 'c/onbUtils';

/**
 * c-onb-drivers - "Set up your application" (prototype renderDrivers / pathHtml).
 * @api vm { readOnly, questions[], path{} } built by c/onbViewModels.driversVm
 * fires onbaction: driver { key, value }
 */
export default class OnbDrivers extends LightningElement {
    @api vm = { questions: [], path: { steps: [], docs: [], notes: [] } };
    _count = 0;
    renderedCallback() {
        registerFocusTargets(this.template);
        // a new question was revealed by the last answer - bring it into view
        const n = (this.vm && this.vm.questions ? this.vm.questions.length : 0);
        if (this._count && n > this._count) {
            const els = this.template.querySelectorAll('.drv-q'), el = els[els.length - 1];
            if (el) { try { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) { /* ignore */ } }
        }
        this._count = n;
    }
    handlePick(e) { fire(this, 'driver', { key: e.currentTarget.dataset.driver, value: e.currentTarget.dataset.value }); }
}
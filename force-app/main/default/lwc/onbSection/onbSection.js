import { LightningElement, api } from 'lwc';
import { registerFocusTargets } from 'c/onbUtils';

/** c-onb-section (prototype section()). @api title, desc, richDesc, flush, locked, focusKey · slots: default, desc, action */
export default class OnbSection extends LightningElement {
    @api title = '';
    @api desc = '';
    @api richDesc = false;
    @api flush = false;
    @api locked = false;
    @api focusKey;

    renderedCallback() { if (this.focusKey) registerFocusTargets(this.template); }
    get cls() { return 'sr-section' + (this.locked ? ' sr-section--locked' : ''); }
    get bodyCls() { return 'sr-section__body' + (this.flush ? ' sr-section__body--flush' : ''); }
    get tabindex() { return this.focusKey ? '-1' : null; }
    get showDesc() { return !!this.desc || !!this.richDesc; }
}
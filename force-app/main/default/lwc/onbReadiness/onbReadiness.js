import { LightningElement, api } from 'lwc';
import { TALLY_HELP } from 'c/onbContentConfig';
import { fire } from 'c/onbUtils';

/** c-onb-readiness (prototype tallyHtml + readinessHtml). @api tally, rows, tallyOnly · fires onbaction: goto {index} */
export default class OnbReadiness extends LightningElement {
    @api tally = { complete: 0, partial: 0, empty: 0 };
    @api rows = [];
    @api tallyOnly = false;
    help = TALLY_HELP;
    get showList() { return !this.tallyOnly; }
    handleGoto(e) { fire(this, 'goto', { index: parseInt(e.currentTarget.dataset.index, 10) }); }
}
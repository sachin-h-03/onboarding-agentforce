import { LightningElement, api } from 'lwc';
import { STATUS, STATUS_HELP } from 'c/onbContentConfig';

/* final and closed statuses belong to no stage */
const NO_STAGE = ['Licence issued', 'Completed', 'Cancelled'];

/** c-onb-badge - application status badge (prototype CMA.ui.badge). With stage (1 | 2) the label says which stage
    the status belongs to: "Stage 1 · Under review". */
export default class OnbBadge extends LightningElement {
    @api status = '';
    @api stage;
    @api extraClass = '';

    get label() {
        const n = parseInt(this.stage, 10);
        return (n === 1 || n === 2) && this.status && NO_STAGE.indexOf(this.status) < 0 ? 'Stage ' + n + ' · ' + this.status : this.status;
    }
    get cls() { return 'badge badge--' + (STATUS[this.status] || 'neutral') + (this.extraClass ? ' ' + this.extraClass : ''); }
    get help() { return STATUS_HELP[this.status] || ''; }
}
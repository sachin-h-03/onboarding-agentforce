import { LightningElement, api } from 'lwc';
import { fire } from 'c/onbUtils';

/**
 * c-onb-record-correction - the records the Authority returned on a multi-record section
 * (one officer, one shareholder, one beneficial owner), with only the returned fields and
 * documents editable. Every other detail of the record is shown read-only for context.
 * @api vm  Journey.recordCorrVm(): { stepKey, title, records: [{ id, name, kind, icon, values, fields, docs, context, whole, ... }] }
 * fires onbaction: rec-value { step, rec, name, value } · files { key, files } (from the upload slots)
 */
export default class OnbRecordCorrection extends LightningElement {
    @api vm;

    get records() {
        return ((this.vm && this.vm.records) || []).map((r) => Object.assign({}, r, { prefix: 'rec-' + r.id + '-', ctxOpen: r.whole }));
    }
    handleAction(e) {
        const d = e.detail || {};
        if (d.act !== 'value') return; // uploads ('files') bubble to the portal unchanged
        e.stopPropagation();
        const rec = e.currentTarget.dataset.rec;
        fire(this, 'rec-value', { step: this.vm.stepKey, rec, name: d.name, value: d.value });
    }
}

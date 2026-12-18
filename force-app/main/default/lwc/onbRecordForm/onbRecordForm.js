import { LightningElement, api } from 'lwc';
import { validateFields } from 'c/onbEngine';
import { focusKey } from 'c/onbUtils';

/**
 * c-onb-record-form - modal form from field configuration (prototype formModal()).
 * @api title, fields, values (initial), saveLabel, error (shown above the fields)
 * @api patch(values) - merge values into the form (e.g. read from a passport) without losing what was typed
 * slot "top" - content above the fields (e.g. c-onb-passport-reader)
 * fires: save { values }, close
 */
export default class OnbRecordForm extends LightningElement {
    @api title = '';
    @api fields = [];
    @api saveLabel = 'Save';
    @api error = '';

    vals = {};
    showErrors = false;

    @api
    get values() { return this.vals; }
    set values(v) { this.vals = JSON.parse(JSON.stringify(v || {})); }

    @api
    patch(values) { this.vals = { ...this.vals, ...JSON.parse(JSON.stringify(values || {})) }; }

    get errors() { return this.showErrors ? validateFields(this.fields || [], this.vals) : {}; }
    get items() { const e = this.errors; return (this.fields || []).map((f) => ({ key: f.name, field: f, error: e[f.name] || '' })); }
    get actions() { return [{ key: 'cancel', label: 'Cancel', close: true }, { key: 'save', label: this.saveLabel, variant: 'primary' }]; }

    handleValue(e) {
        const d = e.detail || {};
        if (d.act !== 'value') return;
        e.stopPropagation();
        this.vals = { ...this.vals, [d.name]: d.value };
    }
    preventSubmit(e) { e.preventDefault(); }
    handleClose() { this.dispatchEvent(new CustomEvent('close')); }
    handleSave() {
        const errs = validateFields(this.fields || [], this.vals);
        const first = (this.fields || []).find((f) => errs[f.name]);
        if (first) {
            this.showErrors = true;
            // eslint-disable-next-line @lwc/lwc/no-async-operation
            setTimeout(() => focusKey('m-' + first.name), 0);
            return;
        }
        this.dispatchEvent(new CustomEvent('save', { detail: { values: JSON.parse(JSON.stringify(this.vals)) } }));
    }
}
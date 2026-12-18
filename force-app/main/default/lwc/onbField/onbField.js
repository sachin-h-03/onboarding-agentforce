import { LightningElement, api } from 'lwc';
import { DIAL } from 'c/onbServiceConfig';
import { todayIso } from 'c/onbDummyData';
import { visible, optionsFor } from 'c/onbEngine';
import { fire, registerFocusTargets, syncTextareas } from 'c/onbUtils';

/**
 * c-onb-field - one configurable field (prototype fieldHtml() in js/service-request.js).
 * Field types: text, email, url, number, date, tel, phone (dial code + number), textarea,
 * select (incl. dependent options via optionsBy), radio, checkbox, checkboxes.
 * @api field   field definition from c/onbServiceConfig
 * @api values  all current values (conditional visibility, dependent options, dial code)
 * @api error   message to show ('' = none)
 * @api prefix  focus-key prefix: "f-" in steps, "m-" in modal forms
 * fires onbaction: value { name, value, input }  (input = true while typing)
 */
export default class OnbField extends LightningElement {
    @api field = {};
    @api values = {};
    @api error = '';
    @api prefix = 'f-';

    renderedCallback() { registerFocusTargets(this.template); syncTextareas(this.template); }

    get name() { return this.field.name; }
    get value() { return (this.values || {})[this.name]; }
    get focusKey() { return this.prefix + this.name; }
    get hidden() { return !visible(this.field, this.values || {}); }
    get span() { const t = this.field.type; return this.field.span === 2 || t === 'textarea' || t === 'checkbox' || t === 'checkboxes' ? ' span-2' : ''; }
    get wrapClass() { return 'field' + this.span + (this.hidden ? ' hidden' : '') + (this.error ? ' has-error' : '') + (this.field.readOnly ? ' is-readonly' : '') + (this.field.locked ? ' is-locked' : ''); }
    get ariaInvalid() { return this.error ? 'true' : null; }
    get ariaRequired() { return this.field.required ? 'true' : null; }
    get ctlId() { return this.prefix + this.name; }
    get helpId() { return this.prefix + this.name + '-help'; }
    get errId() { return this.prefix + this.name + '-error'; }
    get describedBy() { return [this.field.help ? this.helpId : '', this.error ? this.errId : ''].filter(Boolean).join(' ') || null; }
    get showOptional() { return !this.field.readOnly; }

    get isRadio() { return this.field.type === 'radio'; }
    get isGroup() { return this.field.type === 'radio' || this.field.type === 'checkboxes'; }
    get isCheckbox() { return this.field.type === 'checkbox'; }
    get isSelect() { return this.field.type === 'select'; }
    get isTextarea() { return this.field.type === 'textarea'; }
    get isPhone() { return this.field.type === 'phone'; }
    get choiceType() { return this.isRadio ? 'radio' : 'checkbox'; }
    get groupName() { return this.prefix + this.name; }

    get inputType() { return { email: 'email', url: 'url', number: 'number', date: 'date', tel: 'tel' }[this.field.type] || 'text'; }
    get autocomplete() { return this.field.type === 'email' ? 'email' : null; }
    get textValue() { const v = this.value; return v == null ? '' : String(v); }
    get checked() { return !!this.value; }
    get minAttr() { return this.field.minToday ? todayIso() : this.field.min != null ? this.field.min : null; }
    get maxAttr() {
        if (this.field.maxToday) return todayIso();
        const cap = this.field.maxBy ? (this.field.maxBy.map || {})[(this.values || {})[this.field.maxBy.field]] : null;
        return cap != null ? cap : this.field.max != null ? this.field.max : null;
    }

    get options() { return optionsFor(this.field, this.values || {}); }
    get selectOptions() { return this.options.map((o, i) => ({ ...o, key: 'o' + i, selected: o.v === this.value })); }
    get selectDisabled() { return !!this.field.readOnly || (!!this.field.optionsBy && !this.options.length); }
    get selectPlaceholder() { return this.field.optionsBy && !this.options.length ? this.field.placeholderBy || 'Select…' : 'Select…'; }
    get choiceOptions() {
        const v = this.value, list = Array.isArray(v) ? v : [];
        return this.options.map((o, i) => ({ ...o, key: 'c' + i, cls: (this.isRadio ? 'choice' : 'choice choice--check') + ((this.isRadio ? o.v === v : list.indexOf(o.v) > -1) ? ' is-checked' : '') + (this.field.readOnly ? ' is-disabled' : ''), checked: this.isRadio ? o.v === v : list.indexOf(o.v) > -1 }));
    }
    get dialName() { return this.field.dialField || 'dial'; }
    get dialOptions() { const cur = (this.values || {})[this.dialName] || '+971'; return DIAL.map((o) => ({ ...o, selected: o.v === cur })); }

    emit(value, input) { fire(this, 'value', { name: this.name, value, input: !!input }); }
    handleInput(e) { this.emit(e.target.value, e.type === 'input'); }
    handleChange(e) { this.emit(e.target.value, false); }
    handleCheckbox(e) { this.emit(e.target.checked, false); }
    handleDial(e) { fire(this, 'value', { name: this.dialName, value: e.target.value, input: false }); }
    handleChoice(e) {
        if (this.isRadio) { if (e.target.checked) this.emit(e.target.value, false); return; }
        const cur = Array.isArray(this.value) ? this.value.slice() : [];
        const i = cur.indexOf(e.target.value);
        if (e.target.checked && i < 0) cur.push(e.target.value);
        if (!e.target.checked && i > -1) cur.splice(i, 1);
        this.emit(cur, false);
    }
}
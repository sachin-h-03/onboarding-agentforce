import { LightningElement, api } from 'lwc';
import { visible, activityByName } from 'c/onbEngine';

/** c-onb-key-value - read-only field values (prototype kvHtml). @api fields, values */
export default class OnbKeyValue extends LightningElement {
    @api fields = [];
    @api values = {};

    get rows() {
        const values = this.values || {};
        return (this.fields || []).filter((f) => visible(f, values)).map((f) => {
            let v = values[f.name];
            if (f.type === 'activities') {
                const sel = v || [], main = values.mainActivity;
                return { key: f.name, label: f.label, cls: 'span-2', isActivities: true, hasActs: sel.length > 0,
                    actCount: sel.length + ' selected' + (sel.length ? ' · main activity ' + (sel.indexOf(main) > -1 ? 'chosen' : 'not chosen') : ''),
                    acts: sel.map((n) => ({ key: n, name: n, category: activityByName(n).category, isMain: n === main, cls: n === main ? 'is-main' : '' })) };
            }
            if (f.type === 'checkbox') v = v ? 'Yes' : 'No';
            if (f.type === 'phone') v = v ? (values[f.dialField || 'dial'] || '') + ' ' + v : '';
            if (Array.isArray(v)) return { key: f.name, label: f.label, cls: 'span-2', isChips: v.length > 0, empty: !v.length, chips: v.map((x) => ({ key: x, text: x })) };
            return { key: f.name, label: f.label, cls: f.span === 2 ? 'span-2' : '', value: v, empty: v == null || v === '', dir: f.dir || null };
        });
    }
}
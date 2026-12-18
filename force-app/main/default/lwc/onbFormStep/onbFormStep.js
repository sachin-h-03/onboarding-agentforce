import { LightningElement, api } from 'lwc';
import { NAME_APPROVAL_TEXT } from 'c/onbContentConfig';
import { fire } from 'c/onbUtils';

/**
 * c-onb-form-step - renders a configured form step (prototype renderFormStep).
 * @api step     resolved step definition (sections → fields)
 * @api values   application values
 * @api errors   { fieldName: message } - only when errors are being shown
 * @api ncRows   { enFieldName: view-model } for proposed-name status rows
 * @api readOnly submitted application → key/value view
 * @api nameApproval  name approval panel view-model (draft, and the approved reservation when read-only)
 */
export default class OnbFormStep extends LightningElement {
    @api step = {};
    @api values = {};
    @api errors = {};
    @api ncRows = {};
    @api readOnly = false;
    @api nameApproval; // status panel under the proposed names (Journey.nameApprovalVm) - null when not applicable

    get sections() {
        const errs = this.errors || {}, nc = this.ncRows || {}, values = this.values || {};
        return (this.step.sections || []).map((sec) => {
            const fields = sec.fields || [];
            const has = (n) => fields.some((x) => x.name === n);
            const items = fields.map((f) => {
                let ncFor = null;
                if (f.nameCheck && !has(f.nameCheck.ar)) ncFor = f.name;          // corrections: AR field not on screen
                else if (f.translitOf && has(f.translitOf)) ncFor = f.translitOf;  // status row goes after the Arabic field
                return { key: f.name, field: f, error: errs[f.name] || '', isActivities: f.type === 'activities', nc: ncFor ? nc[ncFor] : null, ncKey: 'nc-' + f.name };
            });
            const alert = sec.alert ? Object.assign({}, sec.alert, { cls: 'alert alert--' + sec.alert.kind, style: fields.length ? 'margin-bottom:20px' : '' }) : null;
            const ncSummary = fields.filter((f) => f.nameCheck && values.nameCheck && values.nameCheck[f.name] && nc[f.name])
                .map((f) => ({ key: f.name, label: f.nameCheck.label, badge: nc[f.name].badge, badgeCls: nc[f.name].badgeCls }));
            const la = sec.lockAlert;
            const lockAlert = la && !this.readOnly ? { cls: 'alert alert--' + la.kind + ' na-lock', icon: la.icon, title: la.title, text: la.text } : null;
            const isNames = fields.some((f) => f.nameCheck);
            const rejected = isNames && !this.readOnly && this.nameApproval && this.nameApproval.status === 'Rejected';
            // the same name approval panel in the draft and in read-only views (under review, returned, approved);
            // read-only it only ever carries the approved reservation (Journey.nameApprovalVm), so no actions show
            const approval = isNames ? this.nameApproval || null : null;
            const info = isNames && !approval ? NAME_APPROVAL_TEXT.draftInfo : null; // no separate name request - say how names are approved
            return { key: sec.key || sec.title, title: sec.title, desc: sec.desc || '', alert, fields, hasFields: fields.length > 0, items,
                ncSummary: approval ? [] : ncSummary, // the panel already says the names are approved - no availability lines as well
                lockAlert: lockAlert || (rejected ? { cls: 'alert alert--danger na-lock', icon: 'flag', title: 'Correction needed - your names were not approved', text: 'Change at least one name and check availability.' } : null)
                    || (info ? { cls: 'alert alert--info na-lock', icon: info.icon, title: info.title, text: info.text } : null),
                approval };
        });
    }
    get hasContext() { return !!(this.step.corrContext && this.step.corrContext.length && this.step.type === 'form'); }
    handleLink(e) { e.preventDefault(); fire(this, e.currentTarget.dataset.act); }
}
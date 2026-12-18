import { LightningElement, api } from 'lwc';
import { analyse, THRESH, fp } from 'c/onbOwnershipModel';
import { UBO_FIELDS } from 'c/onbServiceConfig';
import { INFO } from 'c/onbContentConfig';
import { fire, toast, uid, initials, registerFocusTargets } from 'c/onbUtils';

/**
 * c-onb-ubo - Ultimate Beneficial Owner step (prototype renderUbo). UBOs are derived from the ownership structure.
 * @api ownership, companyName, uboOther[], confirmed, readOnly, showErrors, sharesIndex, sharesTitle
 * fires onbaction: goto {index}, ubo-other {list}, value {name:'uboConfirmed', value}
 */
export default class OnbUbo extends LightningElement {
    @api ownership;
    @api companyName = '';
    @api uboOther = [];
    @api confirmed = false;
    @api readOnly = false;
    @api showErrors = false;
    @api sharesIndex = 0;
    @api sharesTitle = '';

    fields = UBO_FIELDS;
    blank = {};
    adding = false;
    thresh = THRESH;
    declaration = INFO.uboDeclaration;

    renderedCallback() { registerFocusTargets(this.template); }

    get a() { return analyse(this.ownership, this.companyName); }
    get hasData() { return this.a.hasData; }
    get editable() { return !this.readOnly; }
    get identifiedDesc() { return 'Calculated automatically from the ownership structure - every natural person holding ' + THRESH + '% or more, directly or indirectly.'; }
    get cards() {
        return this.a.ubos.map((u) => ({
            id: u.id, name: u.name, initials: initials(u.name), sub: (u.d.nationality || '—') + (u.d.passport ? ' · ' + u.d.passport : ''), eff: fp(u.eff),
            path: u.path.map((h, i) => ({ key: u.id + 'a' + i, key2: u.id + 'b' + i, share: fp(h.share), name: h.name })),
            directCls: 'badge ' + (u.direct ? 'badge--info' : 'badge--neutral'),
            directLabel: u.direct ? 'Direct shareholder' : 'Indirect - through ' + (u.path.length - 1) + ' entit' + (u.path.length - 1 === 1 ? 'y' : 'ies'),
            detailCls: 'badge ' + (u.pending ? 'badge--warning' : 'badge--success'), detailLabel: u.pending ? u.pending + ' detail(s) missing' : 'Details complete', pep: u.d.pep === 'Yes'
        }));
    }
    get hasUbos() { return this.cards.length > 0; }
    get others() {
        return (this.uboOther || []).map((u) => ({ ...u, sub: u.nationality + ' · ' + u.passport, share: u.share !== '' && u.share != null ? Number(u.share).toFixed(2) + '%' : '—', removeLabel: 'Remove ' + u.name }));
    }
    get hasOther() { return this.others.length > 0; }
    get declError() { return this.showErrors && !this.confirmed; }
    get declCls() { return 'field' + (this.declError ? ' has-error' : ''); }

    gotoShares(e) { if (e) e.preventDefault(); fire(this, 'goto', { index: this.sharesIndex }); }
    openAdd() { this.adding = true; }
    closeAdd() { this.adding = false; }
    handleAdd(e) {
        const v = e.detail.values;
        this.adding = false;
        fire(this, 'ubo-other', { list: (this.uboOther || []).concat([{ id: uid('u'), name: String(v.name).trim(), type: 'Other means', share: v.share, basis: v.basis, nationality: v.nationality, passport: String(v.passport || '').toUpperCase() }]) });
        toast(this, 'UBO added', v.name);
    }
    remove(e) {
        const id = e.currentTarget.dataset.id;
        fire(this, 'ubo-other', { list: (this.uboOther || []).filter((u) => u.id !== id) });
        toast(this, 'UBO removed');
    }
    handleConfirm(e) { fire(this, 'value', { name: 'uboConfirmed', value: e.target.checked }); }
}
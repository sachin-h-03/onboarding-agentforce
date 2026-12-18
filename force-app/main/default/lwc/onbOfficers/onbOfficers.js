import { LightningElement, api } from 'lwc';
import { OFFICER_FIELDS, ROLES, GCC } from 'c/onbServiceConfig';
import { INFO } from 'c/onbContentConfig';
import { fire, toast, uid, initials } from 'c/onbUtils';

/**
 * c-onb-officers - company / branch officers (prototype renderOfficers + officerModal).
 * @api officers [], roleRules [[role, min, label]], readOnly
 * fires onbaction: officers { officers } (the full updated list)
 */
export default class OnbOfficers extends LightningElement {
    @api officers = [];
    @api roleRules = [];
    @api readOnly = false;

    fields = OFFICER_FIELDS;
    residencyText = INFO.officersResidency;
    form = null;
    confirmRemove = null;
    viewing = null;

    get list() { return this.officers || []; }
    get editable() { return !this.readOnly; }
    get hasOfficers() { return this.list.length > 0; }
    get showAddTop() { return this.editable && this.hasOfficers; }
    get listTitle() { return 'Company officers'; }
    get listDesc() { const n = this.list.length; return n ? n + ' officer' + (n > 1 ? 's' : '') + ' added' : ''; }
    count(role) { return this.list.filter((o) => o.roles.indexOf(role) > -1).length; }
    get rulesText() { return (this.roleRules || []).map((r) => r[2].replace(/^At least/, 'at least')).join(', '); }
    get checks() {
        return (this.roleRules || []).map((c) => {
            const n = this.count(c[0]), met = n >= c[1];
            return { key: c[0], cls: 'sr-check' + (met ? ' is-met' : ''), icon: met ? 'check-circle' : 'alert', label: c[2] + (c[1] > 1 ? ' (' + Math.min(n, c[1]) + '/' + c[1] + ')' : '') };
        });
    }
    get gmAlert() {
        if (this.readOnly) return '';
        return this.list.filter((o) => o.roles.indexOf('General Manager') > -1 && o.nationality && GCC.indexOf(o.nationality) < 0).map((o) => o.name).join(', ');
    }
    get cards() {
        return this.list.map((o) => {
            const roles = o.roles.slice().sort((a, b) => ROLES.indexOf(a) - ROLES.indexOf(b));
            const gm = roles.indexOf('General Manager') > -1;
            return { id: o.id, name: o.name, initials: initials(o.name), nationality: o.nationality || '—', email: o.email || '—', passport: o.passport || '—',
                mobile: ((o.dial || '') + ' ' + (o.mobile || '')).trim() || '—', cls: 'officer-card' + (gm ? ' is-gm' : ''),
                roles: roles.map((r) => ({ key: r, label: r, cls: 'role-pill' + (r === 'General Manager' ? ' is-key' : '') })),
                viewLabel: 'View ' + o.name, editLabel: 'Edit ' + o.name, removeLabel: 'Remove ' + o.name };
        });
    }
    find(id) { return this.list.find((o) => o.id === id); }

    handleAdd() { this.form = { title: 'Add company officer', saveLabel: 'Add officer', values: { roles: [], dial: '+971' } }; }
    handleEdit(e) { const o = this.find(e.currentTarget.dataset.id); this.form = { id: o.id, title: 'Edit officer', saveLabel: 'Save changes', values: o }; }
    handleSave(e) {
        const v = e.detail.values, existing = this.form.id;
        const rec = { id: existing || uid('o'), name: String(v.name).trim(), roles: v.roles, dial: v.dial || '+971', mobile: v.mobile, email: v.email, passport: String(v.passport || '').toUpperCase(), nationality: v.nationality };
        const next = existing ? this.list.map((o) => (o.id === existing ? rec : o)) : this.list.concat([rec]);
        this.form = null;
        fire(this, 'officers', { officers: next });
        toast(this, existing ? 'Officer updated' : 'Officer added', rec.name);
    }
    handleRemove(e) { const o = this.find(e.currentTarget.dataset.id); this.confirmRemove = { id: o.id, name: o.name, title: 'Remove ' + o.name + '?' }; }
    get removeActions() { return [{ key: 'cancel', label: 'Cancel', close: true }, { key: 'ok', label: 'Remove', variant: 'primary' }]; }
    doRemove() {
        const c = this.confirmRemove;
        this.confirmRemove = null;
        fire(this, 'officers', { officers: this.list.filter((o) => o.id !== c.id) });
        toast(this, 'Officer removed', c.name);
    }
    handleView(e) {
        const o = this.find(e.currentTarget.dataset.id);
        this.viewing = { name: o.name, pairs: [['Roles', o.roles.join(', ')], ['Mobile', o.dial + ' ' + o.mobile], ['Email', o.email], ['Passport number', o.passport], ['Nationality', o.nationality]].map((p, i) => ({ key: 'p' + i, label: p[0], value: p[1] || '—' })) };
    }
    closeAll() { this.form = null; this.confirmRemove = null; this.viewing = null; }
}
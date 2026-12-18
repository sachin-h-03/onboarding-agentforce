import { LightningElement, api } from 'lwc';
import { OFFICER_FIELDS, ROLES, GCC } from 'c/onbServiceConfig';
import { INFO } from 'c/onbContentConfig';
import { fire, toast, uid, initials } from 'c/onbUtils';

/**
 * c-onb-officers - company / branch officers (prototype renderOfficers + officerModal).
 * @api officers [], roleRules [[role, min, label]], readOnly
 * @api docFiles  Salesforce record page only: { Application_Document__c id: { contentDocumentId, fileName } } - shows each
 *                officer's passport copy on the card and in the view, and opens it (fires file-preview { contentDocumentId })
 * fires onbaction: officers { officers } (the full updated list)
 *
 * The officer form starts with the passport, the same flow as adding an owner (c-onb-passport-reader): the name,
 * nationality and passport number read from it fill the form; an expired or wrong document, a read still running or
 * a value marked "Please check" stops the save. The passport file, its document id (real requests) and the expiry
 * date are kept on the officer: { passportDoc, passportDocId, passportExpiry, dob }.
 */
export default class OnbOfficers extends LightningElement {
    @api officers = [];
    @api roleRules = [];
    @api readOnly = false;
    @api docFiles = null;

    fields = OFFICER_FIELDS;
    residencyText = INFO.officersResidency;
    form = null;
    formError = '';
    pp = null; // last passportchange detail of the form's reader (null = untouched)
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
                file: this.showFiles ? this.passportFile(o) : null,
                viewLabel: 'View ' + o.name, editLabel: 'Edit ' + o.name, removeLabel: 'Remove ' + o.name };
        });
    }
    get showFiles() { return !!this.docFiles; }
    /** The officer's stored passport copy: { name, contentDocumentId } or { name, missing } */
    passportFile(o) {
        const f = (o.passportDocId && this.docFiles && this.docFiles[o.passportDocId]) || null;
        if (f) return { name: f.fileName || o.passportDoc || 'Passport', contentDocumentId: f.contentDocumentId, label: 'Open passport copy of ' + o.name };
        return { name: o.passportDoc ? o.passportDoc + ' (not stored in Salesforce)' : 'Not uploaded', missing: true };
    }
    handleOpenFile(e) {
        const id = e.currentTarget.dataset.doc;
        if (id) fire(this, 'file-preview', { contentDocumentId: id });
    }
    find(id) { return this.list.find((o) => o.id === id); }

    handleAdd() { this.openForm({ title: 'Add company officer', saveLabel: 'Add officer', values: { roles: [], dial: '+971' }, savedFile: '' }); }
    handleEdit(e) { const o = this.find(e.currentTarget.dataset.id); this.openForm({ id: o.id, title: 'Edit officer', saveLabel: 'Save changes', values: o, savedFile: o.passportDoc || '' }); }
    openForm(form) { this.pp = null; this.formError = ''; this.form = form; }

    /* ---------------- passport ---------------- */
    get recordForm() { return this.template.querySelector('c-onb-record-form'); }
    /** The name typed so far, compared with the passport on a real read. */
    nameHint = () => { const f = this.recordForm; return (f && f.values && f.values.name) || ''; };
    handlePassport(e) {
        const d = e.detail || {};
        this.pp = d;
        this.formError = '';
        const v = d.values || {};
        if (!Object.keys(v).length || !this.recordForm) return;
        const patch = {}, name = [v.firstName, v.lastName].filter(Boolean).join(' ');
        if (name) patch.name = name;
        if (v.passport) patch.passport = String(v.passport).toUpperCase();
        const nat = (this.fields.find((f) => f.name === 'nationality') || {}).options || [];
        if (v.nationality && nat.indexOf(v.nationality) > -1) patch.nationality = v.nationality;
        this.recordForm.patch(patch);
    }
    /** Why the officer can't be saved yet because of the passport, or ''. */
    passportBlock() {
        const p = this.pp;
        if (!p) return '';
        if (p.phase === 'reading') return 'Wait a moment - we are still reading the passport.';
        if (p.phase === 'done' && p.blocking) return 'This passport can’t be accepted. Upload the officer’s current, valid passport before saving.';
        if (p.toCheck) return 'Check the passport details marked “Please check” - confirm them or correct them.';
        return '';
    }
    /** Passport fields kept on the officer: untouched form → as before; removed or manual → none. */
    passportFields(prev) {
        const p = this.pp;
        if (!p) return { passportDoc: prev.passportDoc, passportDocId: prev.passportDocId, passportExpiry: prev.passportExpiry, dob: prev.dob };
        if (p.phase !== 'done') return {};
        if (p.saved) return { passportDoc: prev.passportDoc, passportDocId: prev.passportDocId, passportExpiry: prev.passportExpiry, dob: prev.dob };
        return { passportDoc: p.file, passportDocId: p.docId || undefined, passportExpiry: p.values.passportExpiry, dob: p.values.dob };
    }

    handleSave(e) {
        const block = this.passportBlock();
        if (block) { this.formError = block; return; }
        const v = e.detail.values, existing = this.form.id, prev = existing ? this.find(existing) || {} : {};
        const rec = { id: existing || uid('o'), name: String(v.name).trim(), roles: v.roles, dial: v.dial || '+971', mobile: v.mobile, email: v.email, passport: String(v.passport || '').toUpperCase(), nationality: v.nationality };
        Object.entries(this.passportFields(prev)).forEach(([k, x]) => { if (x) rec[k] = x; });
        const next = existing ? this.list.map((o) => (o.id === existing ? rec : o)) : this.list.concat([rec]);
        this.form = null;
        this.pp = null;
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
        const file = this.showFiles ? this.passportFile(o) : null;
        this.viewing = { name: o.name, file, pairs: [['Roles', o.roles.join(', ')], ['Mobile', o.dial + ' ' + o.mobile], ['Email', o.email], ['Passport number', o.passport], ['Passport expiry', o.passportExpiry], file ? null : ['Passport file', o.passportDoc], ['Nationality', o.nationality]].filter(Boolean).map((p, i) => ({ key: 'p' + i, label: p[0], value: p[1] || '—' })) };
    }
    closeAll() { this.form = null; this.pp = null; this.formError = ''; this.confirmRemove = null; this.viewing = null; }
}
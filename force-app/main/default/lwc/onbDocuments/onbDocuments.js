import { LightningElement, api } from 'lwc';
import { INFO } from 'c/onbContentConfig';
import { toast, download } from 'c/onbUtils';
import { realRequestId } from 'c/onbAiFiles';

/**
 * c-onb-documents - documents step (prototype renderDocuments / mountUploads).
 * @api step (uploads[], corrContext[]), uploads (values: { key: files[] }), generated [names], readOnly, showErrors, companyName
 * @api allSlots  [{ key, label, step }] every document open for the applicant, on all documents steps: what c-onb-bulk-upload
 *                may file under (shown on a real request only)
 * @api docFiles  Salesforce record page only: stored files by Application_Document__c id (see c-onb-document-upload)
 */
export default class OnbDocuments extends LightningElement {
    @api step = {};
    @api uploads = {};
    @api generated = [];
    @api readOnly = false;
    @api showErrors = false;
    @api companyName = '';
    @api docFiles = null;
    @api allSlots = [];

    demoNote = INFO.demoUploads;

    get editable() { return !this.readOnly; }
    get showBulk() { return this.editable && (this.allSlots || []).length > 1 && !!realRequestId(); }
    get hasGenerated() { return (this.generated || []).length > 0; }
    get generatedList() { return (this.generated || []).map((g) => ({ key: g, name: g, label: 'Download ' + g })); }
    get uploadDesc() {
        if (this.readOnly) return '';
        const reqd = (this.step.uploads || []).filter((u) => u.required);
        const done = reqd.filter((u) => ((this.uploads || {})[u.key] || []).length).length;
        return done + ' of ' + reqd.length + ' required documents uploaded';
    }
    get slots() {
        const up = this.uploads || {};
        return (this.step.uploads || []).map((u) => ({ key: u.key, doc: u, files: up[u.key] || [], invalid: !!(this.showErrors && u.required && !(up[u.key] || []).length) }));
    }
    get hasContext() { return !!(this.step.corrContext && this.step.corrContext.length); }
    get context() {
        const up = this.uploads || {};
        return (this.step.corrContext || []).map((u) => { const f = up[u.key] || []; return { key: u.key, label: u.label, files: f.length ? f.map((x) => x.name).join(', ') : 'Not provided' }; });
    }
    file(name) { return name.replace(/[^\w]+/g, '_') + '.txt'; }
    downloadOne(e) {
        const g = e.currentTarget.dataset.name;
        download(this.file(g), g + '\nGenerated for ' + (this.companyName || 'your company') + ' (demonstration placeholder)');
        toast(this, 'Downloaded', g);
    }
    downloadAll() {
        const list = this.generated || [];
        list.forEach((g, i) => {
            // eslint-disable-next-line @lwc/lwc/no-async-operation
            setTimeout(() => download(this.file(g), g + ' (demonstration placeholder)'), i * 150);
        });
        toast(this, 'Downloading ' + list.length + ' documents');
    }
}
import { LightningElement, api } from 'lwc';
import { visibleQuestions, normalise, optLabel } from 'c/onbRules';
import { initials } from 'c/onbUtils';

/**
 * c-onb-step-summary (prototype summaryFor()). Read-only summary of one step.
 * @api step, values, shares (share summary VM), ubo (UBO summary VM), generatedCount
 */
export default class OnbStepSummary extends LightningElement {
    @api step = {};
    @api values = {};
    @api shares;
    @api ubo;
    @api generatedCount = 0;

    get type() { return this.step.type; }
    get isForm() { return this.type === 'form'; }
    get isOfficers() { return this.type === 'officers'; }
    get isShares() { return this.type === 'share-capital'; }
    get isUbo() { return this.type === 'ubo'; }
    get isDocuments() { return this.type === 'documents' || this.type === 'doc-generation'; }
    get showGenNote() { return this.type === 'documents' && !!this.generatedCount && !((this.values || {}).docGen); }
    get isDrivers() { return this.type === 'drivers'; }

    get formSections() {
        return (this.step.sections || []).filter((s) => s.fields && s.fields.length).map((s, i) => ({ key: s.key || s.title, title: s.title, fields: s.fields, divider: i > 0 }));
    }
    get officers() {
        return ((this.values || {}).officers || []).map((o) => ({ id: o.id, name: o.name, initials: initials(o.name), sub: o.nationality + ' · ' + o.passport + ' · ' + o.email, roles: o.roles }));
    }
    get hasOfficers() { return this.officers.length > 0; }
    get hasUboChips() { return !!(this.ubo && this.ubo.chips && this.ubo.chips.length); }
    get uboConfirmText() { return this.ubo && this.ubo.confirmed ? '✓ Beneficial ownership declaration confirmed' : 'Declaration not yet confirmed'; }
    get docRows() {
        const up = (this.values || {}).uploads || {};
        return (this.step.uploads || []).map((u) => {
            const f = up[u.key] || [];
            return { key: u.key, label: u.label + (u.required ? ' *' : ''), files: f, hasFiles: f.length > 0, missingCls: u.required ? 'text-red' : 'text-faint' };
        });
    }
    get driverRows() {
        const n = normalise(this.values || {});
        return visibleQuestions(n).map((q) => ({ key: q.key, label: q.title, value: n[q.key] ? optLabel(q.key, n[q.key]) : '—' }));
    }
}
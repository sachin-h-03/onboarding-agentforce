import { LightningElement, api } from 'lwc';
import { fire, toast, download, registerFocusTargets } from 'c/onbUtils';

/**
 * c-onb-doc-generation - "Document Generation" step.
 *   Blocked until a proposed name is approved and reserved by the Authority (explains why, links to the names).
 *   Then: generate the pack (SIMULATED), download each generated document, and upload its signed + notarised
 *   copy in its own placeholder - or raise the optional Document Notarization sub-service, whose output fills
 *   the placeholders. While that request is open the application cannot be submitted.
 * @api vm  view-model from Journey.docGenVm()
 * fires onbaction: goto {index} · dg-generate · ntr-create · ntr-cancel · ntr-simulate {to} · ntr-slot {slot} · ntr-change-slot · lr-view {key} · files {key, files} (from c-onb-document-upload)
 */
export default class OnbDocGeneration extends LightningElement {
    @api vm = {};
    confirm = null; // 'regenerate' | 'ntr-create' | 'ntr-cancel'
    slotChoice = ''; // the slot picked but not yet confirmed
    slotError = false;

    renderedCallback() { registerFocusTargets(this.template); }

    get ntr() { return this.vm.ntr || {}; }
    get showNtr() { return !!this.vm.generated && !!this.vm.ntr && !this.vm.readOnly; }
    get showNtrReadOnly() { return !!this.vm.generated && this.vm.readOnly && !!this.ntr.exists; }

    /* ---------- confirmations ---------- */
    get confirmOpen() { return !!this.confirm; }
    get isRegen() { return this.confirm === 'regenerate'; }
    get isCreate() { return this.confirm === 'ntr-create'; }
    get isCancel() { return this.confirm === 'ntr-cancel'; }
    get confirmTitle() {
        return { regenerate: 'Regenerate your documents?', 'ntr-create': 'Request Document Notarization?', 'ntr-cancel': 'Cancel the notarization request?' }[this.confirm];
    }
    get confirmActions() {
        const yes = { regenerate: 'Regenerate', 'ntr-create': 'Create request', 'ntr-cancel': 'Cancel request' }[this.confirm];
        const no = this.confirm === 'ntr-cancel' ? 'Keep request' : 'Not now';
        return [{ key: 'no', label: no, close: true }, { key: 'yes', label: yes, variant: 'primary' }];
    }
    get regenText() { return this.vm.uploadedCount ? 'The ' + this.vm.uploadedCount + ' notarised cop' + (this.vm.uploadedCount > 1 ? 'ies' : 'y') + ' you uploaded will be removed - they no longer match the new documents. Download the new documents, sign and notarise them, then upload them again.' : 'The documents are generated again from your current details.'; }

    closeConfirm() { this.confirm = null; }
    confirmYes() {
        const c = this.confirm;
        this.confirm = null;
        if (c === 'regenerate') fire(this, 'dg-generate');
        else if (c === 'ntr-create') fire(this, 'ntr-create');
        else if (c === 'ntr-cancel') fire(this, 'ntr-cancel');
    }

    /* ---------- actions ---------- */
    goNames(e) { e.preventDefault(); fire(this, 'na-goto'); }
    viewDetails() { fire(this, 'lr-view', { key: 'ntr' }); }
    generate() { fire(this, 'dg-generate'); }
    regenerate() { if (this.vm.uploadedCount) this.confirm = 'regenerate'; else fire(this, 'dg-generate'); }
    askCreate() { this.confirm = 'ntr-create'; }
    askCancel() { this.confirm = 'ntr-cancel'; }
    /* ---- notary appointment: choose 1 of the slots the Authority offered ---- */
    get chosenSlot() {
        const slots = this.ntr.slots || [];
        if (this.slotChoice && slots.some((x) => x.key === this.slotChoice)) return this.slotChoice;
        const cur = slots.find((x) => x.current);
        return cur ? cur.key : '';
    }
    get slotCards() {
        const pick = this.chosenSlot;
        return (this.ntr.slots || []).map((x) => Object.assign({}, x, { checked: x.key === pick, cls: 'ntr-slot' + (x.key === pick ? ' is-selected' : '') + (x.current ? ' is-current' : '') }));
    }
    get slotHeading() { return this.ntr.rebooking ? 'Choose a different appointment slot' : 'Choose your notary appointment - ' + this.ntr.slotCount + ' slots offered'; }
    get confirmLabel() {
        const x = (this.ntr.slots || []).find((y) => y.key === this.chosenSlot);
        return x ? 'Confirm ' + x.day + ' ' + x.date + ', ' + x.time.split(' ')[0] : 'Confirm slot';
    }
    get confirmDisabled() { const x = (this.ntr.slots || []).find((y) => y.key === this.chosenSlot); return !x; }
    get apptDay() { return this.ntr.appointment ? this.ntr.appointment.date.split(' ')[0] : ''; }
    get apptMonth() { return this.ntr.appointment ? this.ntr.appointment.date.split(' ')[1] : ''; }
    pickSlot(e) { this.slotChoice = e.target.value; this.slotError = false; }
    confirmSlot() {
        const k = this.chosenSlot;
        if (!k) { this.slotError = true; return; }
        this.slotChoice = '';
        fire(this, 'ntr-slot', { slot: k });
    }
    changeSlot() { this.slotChoice = ''; fire(this, 'ntr-change-slot'); }
    simSlots() { fire(this, 'ntr-simulate', { to: 'slots' }); }
    simProgress() { fire(this, 'ntr-simulate', { to: 'progress' }); }
    simComplete() { fire(this, 'ntr-simulate', { to: 'complete' }); }
    downloadOne(e) {
        const name = e.currentTarget.dataset.name, file = e.currentTarget.dataset.file;
        download(file.replace(/\.pdf$/, '.txt'), name + '\nGenerated for ' + (this.vm.companyName || 'your company') + ' (demonstration placeholder - in production a PDF generated from the approved name and your details)');
        toast(this, 'Downloaded', name);
    }
    downloadAll() {
        const docs = this.vm.docs || [];
        docs.forEach((d, i) => {
            // eslint-disable-next-line @lwc/lwc/no-async-operation
            setTimeout(() => download(d.file.replace(/\.pdf$/, '.txt'), d.name + ' (demonstration placeholder)'), i * 150);
        });
        toast(this, 'Downloading ' + docs.length + ' documents');
    }
}

import { LightningElement, api } from 'lwc';
import { checkFile, docRules } from 'c/onbRules';
import { fire, toast, uid, fileSize, fmtDate, today, download, registerFocusTargets } from 'c/onbUtils';
import { READABLE, blobs, checkOf, readDocument, realRequestId } from 'c/onbAiFiles';

/**
 * c-onb-document-upload (prototype CMA.Upload).
 * Files are validated (type, size) and the upload is SIMULATED with a progress bar; only file metadata is kept in the
 * application state. Exception (P4): on a real request, documents AI can read (lease, licences, certificates - see
 * c/onbAiFiles READABLE) are kept on the application in Salesforce and checked - expiry, age, the name on the document -
 * and the result is shown under the file (f.aiCheck) and saved with it.
 * @api doc       document config { key, label, description, required, tip, template, accept, maxSizeMb }
 * @api files     [{ id, name, size, type, date, progress }]
 * @api readOnly, invalid (show "required" error), single (one file only)
 * @api docFiles  Salesforce record page only: { Application_Document__c id: { contentDocumentId } } - a file kept in
 *                Salesforce (f.aiDocId) opens in the file preview (fires file-preview { contentDocumentId })
 * fires onbaction: files { key, files }
 */
export default class OnbDocumentUpload extends LightningElement {
    @api doc = {};
    @api readOnly = false;
    @api invalid = false;
    @api docFiles = null;
    @api single = false; // true → one file only (prototype: multiple unless told otherwise)

    list = [];
    error = '';
    over = false;
    previewing = null;
    timers = [];

    @api
    get files() { return this.list; }
    set files(v) {
        const local = new Map(this.list.map((f) => [f.id, f]));
        const incoming = (v || []).map((f) => {
            const l = local.get(f.id); // keep a document check still running (not saved until it ends)
            return l && l.aiCheck && !f.aiCheck ? { ...f, aiCheck: l.aiCheck, aiDocId: l.aiDocId } : { ...f };
        });
        // keep files still "uploading" locally; take everything else from the application state
        const pending = this.list.filter((f) => f.progress < 100 && !incoming.some((x) => x.id === f.id));
        this.list = incoming.concat(pending);
    }

    renderedCallback() { registerFocusTargets(this.template); }
    disconnectedCallback() { this.timers.forEach((t) => clearInterval(t)); }

    get key() { return this.doc.key; }
    get label() { return this.doc.label; }
    get description() { return this.doc.description; }
    get required() { return !!this.doc.required; }
    get tip() { return this.doc.tip; }
    get focusKey() { return 'up-' + this.doc.key; }
    get rules() { return docRules(this.doc); }
    get editable() { return !this.readOnly; }
    get showTemplate() { return !!this.doc.template && !this.readOnly; }
    get hasFiles() { return this.list.length > 0; }
    get complete() { return this.list.some((f) => f.progress >= 100); }
    get canAdd() { return !this.readOnly && (this.allowMany || this.list.length === 0); }
    get allowMany() { return !this.single; }
    get showRequired() { return this.invalid && this.required && !this.complete; }
    /** The worst check among the uploaded files: bad | warn | wait | ok, or '' when nothing is uploaded yet */
    get state() {
        if (!this.complete) return '';
        const has = (s) => this.list.some((f) => f.aiCheck && f.aiCheck.state === s);
        return ['bad', 'warn', 'wait'].find(has) || 'ok';
    }
    get stateBadge() {
        const b = { bad: ['danger', 'Check this file'], warn: ['warning', 'Please review'], wait: ['info', 'Checking'], ok: ['success', 'Uploaded'] }[this.state];
        return b ? { cls: 'badge badge--plain upload__state badge--' + b[0], text: b[1] } : null;
    }
    get rootCls() { return 'upload' + (this.complete ? ' is-complete is-' + this.state : '') + (this.showRequired || this.error ? ' has-error' : ''); }
    get statusIcon() { return this.state === 'bad' || this.state === 'warn' ? 'alert' : this.complete ? 'check' : this.showRequired ? 'alert' : 'upload'; }
    get dropCls() { return 'dropzone' + (this.hasFiles ? ' is-more' : '') + (this.over ? ' is-over' : ''); }
    get dropLabel() { return this.hasFiles ? 'Add another file' : 'Click to upload'; }
    stored(f) {
        const d = f.aiDocId && this.docFiles ? this.docFiles[f.aiDocId] : null;
        return d ? d.contentDocumentId : '';
    }
    get fileRows() {
        return this.list.map((f) => ({
            ...f, storedId: this.stored(f), ext: (f.name.split('.').pop() || '').toUpperCase().slice(0, 4), uploading: f.progress < 100,
            iconCls: 'file__icon' + (/\.(png|jpe?g)$/i.test(f.name) ? ' file__icon--image' : ''),
            hasCheck: !!f.aiCheck, checkCls: 'doc-check is-' + ((f.aiCheck && f.aiCheck.state) || 'wait'), checkText: (f.aiCheck && f.aiCheck.text) || '',
            checkVals: (f.aiCheck && f.aiCheck.vals) || '',
            meta: f.progress < 100 ? 'Uploading… ' + f.progress + '%' : (f.size ? fileSize(f.size) + ' · ' : '') + 'Uploaded ' + fmtDate(f.date) + (this.stored(f) ? ' · Stored in Salesforce' : ''),
            barStyle: 'width:' + f.progress + '%', previewLabel: (this.stored(f) ? 'Open ' : 'Preview ') + f.name, removeLabel: 'Remove ' + f.name
        }));
    }

    emit() {
        const clean = this.list.filter((f) => f.progress >= 100).map((f) => {
            const row = { id: f.id, name: f.name, size: f.size, type: f.type, date: f.date, progress: 100 };
            if (f.aiCheck && f.aiCheck.state !== 'wait') { row.aiCheck = f.aiCheck; row.aiDocId = f.aiDocId; }
            return row;
        });
        fire(this, 'files', { key: this.key, files: clean });
    }
    addFiles(fileList) {
        this.error = '';
        let arr = Array.from(fileList || []);
        if (!this.allowMany) arr = arr.slice(0, 1);
        const added = [];
        arr.forEach((file) => {
            const err = checkFile(file, this.doc);
            if (err) { this.error = err; return; }
            const f = { id: uid('f'), name: file.name, size: file.size, type: file.type, date: today(), progress: 0 };
            blobs.set(f.id, file);
            added.push(f);
        });
        this.list = this.list.concat(added);
        added.forEach((f) => this.simulateProgress(f.id));
    }
    /* SIMULATED upload: progress only - the file never leaves the browser */
    simulateProgress(id) {
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        const t = setInterval(() => {
            let done = false;
            this.list = this.list.map((f) => {
                if (f.id !== id) return f;
                const p = Math.min(100, f.progress + 20 + Math.floor(Math.random() * 25));
                done = p >= 100;
                return { ...f, progress: p };
            });
            if (done) { clearInterval(t); this.emit(); this.check(id); }
        }, 140);
        this.timers.push(t);
    }

    /* P4: a document AI can read is kept on the real request and checked; the result shows under the file */
    check(id) {
        const blob = blobs.get(id);
        if (!blob || !READABLE[this.key] || !realRequestId()) return;
        this.setCheck(id, { state: 'wait', text: 'Checking the document…' });
        readDocument(this.key, blob, '')
            .then((res) => {
                const c = checkOf(res);
                this.setCheck(id, c, res.documentId);
                this.emit();
                if (c.state === 'bad') toast(this, this.label + ': ' + c.text, 'Upload a valid document.', 'error');
            })
            .catch((err) => {
                if (err && err.offline) { this.setCheck(id, null); return; }
                this.setCheck(id, { state: 'warn', text: (err && err.body && err.body.message) || (err && err.message) || 'Couldn’t be checked automatically - the reviewer will check it.' });
                this.emit();
            });
    }
    setCheck(id, check, docId) {
        this.list = this.list.map((f) => (f.id === id ? { ...f, aiCheck: check || undefined, aiDocId: docId || f.aiDocId } : f));
    }

    handleFiles(e) { this.addFiles(e.target.files); e.target.value = ''; }
    dropKey(e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (this.refs.file) this.refs.file.click(); }
    }
    dragOver(e) { if (this.readOnly) return; e.preventDefault(); this.over = true; }
    dragLeave(e) { e.preventDefault(); this.over = false; }
    handleDrop(e) {
        e.preventDefault(); this.over = false;
        if (!this.readOnly && e.dataTransfer && e.dataTransfer.files.length) this.addFiles(e.dataTransfer.files);
    }
    remove(e) {
        const id = e.currentTarget.dataset.id;
        this.list = this.list.filter((f) => f.id !== id);
        blobs.delete(id);
        this.emit();
        toast(this, 'File removed');
    }
    preview(e) {
        const f = this.list.find((x) => x.id === e.currentTarget.dataset.id);
        if (!f) return;
        const storedId = this.stored(f);
        if (storedId) { fire(this, 'file-preview', { contentDocumentId: storedId }); return; }
        const blob = blobs.get(f.id);
        let url = '';
        try { if (blob) url = URL.createObjectURL(blob); } catch (err) { url = ''; }
        this.previewing = { note: f.aiDocId ? 'This file is kept with your application. It can be previewed only in the browser session it was selected in.' : 'Only files selected in this browser session can be previewed. Nothing is stored in Salesforce in this demonstration.',
            name: f.name, size: f.size ? fileSize(f.size) : '', url, isImage: !!(url && /^image\//.test(blob.type)), isPdf: !!(url && blob.type === 'application/pdf') };
    }
    closePreview() {
        try { if (this.previewing && this.previewing.url) URL.revokeObjectURL(this.previewing.url); } catch (e) { /* ignore */ }
        this.previewing = null;
    }
    downloadTemplate() {
        download(String(this.label).replace(/\W+/g, '_') + '_Template.txt', this.label + ' - template (demonstration placeholder)');
        toast(this, 'Template downloaded');
    }
}

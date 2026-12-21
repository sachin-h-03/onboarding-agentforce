import { LightningElement, api } from 'lwc';
import { checkFile, docRules } from 'c/onbRules';
import { fire, toast, uid, fileSize, today, plural } from 'c/onbUtils';
import { blobs, checkOf, discardDocument, fileDocument, unfiledDocuments, uploadForSorting, waitForResult } from 'c/onbAiFiles';

const SURE = 0.8; // recognised with at least this confidence: filed without asking
const MAX_FILES = 10;
const WAIT = { state: 'wait', text: 'Checking the document…', vals: '' };
const FILES = { accept: ['pdf', 'png', 'jpg'], maxSizeMb: 10 }; // photos are shrunk before upload; PDFs over 3 MB are refused then

/**
 * c-onb-bulk-upload - "Add all your documents at once" (Stage 2, real requests only).
 * Each file is kept on the application, recognised and read by AI (OnbDocumentSorter). A clear match is filed under its
 * document with the result of the checks; for anything else the applicant chooses the document, or deletes the file.
 * Every filed file can be moved from the same list. Files left unfiled (page closed, not decided) come back here.
 * @api slots  [{ key, label, step }] the documents open for the applicant, on all documents steps
 * @api uploads  the application's files by document key: shows when a filed file was removed below
 * fires onbaction: file-put { key, file, update } - key '' takes the file out; update: only when it is still there
 */
export default class OnbBulkUpload extends LightningElement {
    @api slots = [];
    @api uploads = {};

    rows = []; // { id, name, size, type, date, docId, state: queued|uploading|reading|filing|filed|choose|failed, key, text, check }
    errors = [];
    over = false;
    gone = false;
    queue = Promise.resolve();

    connectedCallback() {
        this.gone = false;
        unfiledDocuments()
            .then((docs) => {
                if (this.gone) return;
                const back = docs.filter((d) => !this.rows.some((r) => r.docId === d.documentId))
                    .map((d) => ({ id: uid('f'), name: d.fileName, size: 0, type: '', date: today(), docId: d.documentId, state: 'reading' }));
                this.rows = back.concat(this.rows);
                back.forEach((r) => this.read(r.id));
            })
            .catch(() => { /* nothing to bring back; uploading still works */ });
    }
    disconnectedCallback() { this.gone = true; } // what is still running is picked up from Salesforce next time

    /* ---------------- view ---------------- */
    get rules() { return docRules(FILES); }
    get dropCls() { return 'dropzone bulk__drop' + (this.over ? ' is-over' : ''); }
    get hasRows() { return this.rows.length > 0; }
    get errorRows() { return this.errors.map((text, i) => ({ key: 'e' + i, text })); }
    get busy() { return this.rows.some((r) => this.working(r)); }
    working(r) { return ['queued', 'uploading', 'reading', 'filing'].includes(r.state); }
    get summary() {
        const n = (s) => this.rows.filter((r) => r.state === s).length;
        const busy = this.rows.filter((r) => this.working(r)).length, filed = n('filed'), ask = n('choose'), failed = n('failed');
        return [busy && 'Reading ' + plural(busy, 'file') + '…', filed && filed + ' added', ask && ask + (ask === 1 ? ' needs' : ' need') + ' your choice', failed && failed + ' not uploaded'].filter(Boolean).join(' · ');
    }
    get showClear() { return !this.busy && this.rows.some((r) => r.state === 'filed' || r.state === 'failed'); }
    get fileRows() {
        const steps = new Set(this.slots.map((s) => s.step)).size;
        return this.rows.map((r) => {
            const busy = this.working(r), filed = r.state === 'filed', removed = filed && !this.inUse(r), ask = r.state === 'choose' || removed;
            return {
                ...r, ext: (r.name.split('.').pop() || '').toUpperCase().slice(0, 4),
                cls: 'file bulk__row' + (ask ? ' is-ask' : ''),
                line: busy ? { queued: 'Waiting…', uploading: 'Uploading…', reading: 'Recognising the document…', filing: 'Saving…' }[r.state] : removed ? 'Removed from its document. Choose where it goes to use it again.' : r.text || (r.check && r.check.text) || '',
                vals: filed && !removed && r.check ? r.check.vals || '' : '',
                lineCls: 'doc-check is-' + (busy ? 'wait' : r.state === 'failed' ? 'bad' : ask ? 'warn' : (r.check && r.check.state) || 'ok'),
                showSelect: filed || ask, showDelete: r.state === 'choose' || r.state === 'failed',
                selectLabel: 'Document for ' + r.name, deleteLabel: 'Delete ' + r.name,
                options: (ask ? [{ key: '-', value: '', label: 'Choose the document…', selected: true }] : [])
                    .concat(this.slots.map((s) => ({ key: s.key, value: s.key, label: s.label + (steps > 1 ? ' - ' + s.step : ''), selected: !ask && s.key === r.key })))
            };
        });
    }
    label(key) { const s = this.slots.find((x) => x.key === key); return s ? s.label : ''; }
    row(id) { return this.rows.find((r) => r.id === id); }
    set(id, patch) { this.rows = this.rows.map((r) => (r.id === id ? { ...r, ...patch } : r)); }

    /* ---------------- upload, recognise, file ---------------- */
    addFiles(list) {
        this.errors = [];
        const room = MAX_FILES - this.rows.filter((r) => this.working(r)).length;
        const all = Array.from(list || []), files = all.slice(0, Math.max(0, room));
        if (all.length > files.length) this.errors = ['Up to ' + MAX_FILES + ' files at a time. ' + plural(all.length - files.length, 'file was', 'files were') + ' not added.'];
        const added = [];
        files.forEach((file) => {
            const err = checkFile(file, FILES);
            if (err) { this.errors = this.errors.concat([err]); return; }
            const id = uid('f');
            blobs.set(id, file);
            added.push({ id, name: file.name, size: file.size, type: file.type, date: today(), state: 'queued' });
        });
        this.rows = this.rows.concat(added);
        // one upload after the other (each may be 3 MB); reading runs side by side
        added.forEach((r) => { this.queue = this.queue.then(() => this.upload(r.id)); });
    }
    upload(id) {
        this.set(id, { state: 'uploading' });
        return uploadForSorting(blobs.get(id))
            .then((docId) => { this.set(id, { docId, state: 'reading' }); this.read(id); })
            .catch((e) => this.set(id, { state: 'failed', text: message(e, 'The file could not be uploaded. Try again.') }));
    }
    read(id) {
        waitForResult(this.row(id).docId)
            .then((res) => {
                const r = this.row(id);
                if (this.gone || !r || r.state !== 'reading') return undefined;
                const open = !!this.label(res.sortedAs);
                if (!res.error && open && res.sortConfidence >= SURE) return this.file(id, res.sortedAs, res);
                this.set(id, { state: 'choose', text: whyAsk(res, this.label(res.sortedAs)) });
                return undefined;
            })
            .catch(() => { if (!this.gone) this.set(id, { state: 'choose', text: 'The document could not be recognised. Choose which one it is.' }); });
    }
    /**
     * Files the document under key (first time, or moved). The application's answers are changed first, then Salesforce:
     * leaving the page in between loses nothing, because a document still unfiled comes back and is filed again as the
     * same file (its id comes from the document).
     */
    file(id, key, res) {
        const before = this.row(id);
        this.set(id, { state: 'filing' });
        this.put(id, key, res ? checkOf(res) : WAIT);
        return fileDocument(before.docId, key)
            .then((r) => {
                this.set(id, { state: 'filed', key, text: '' });
                if (r.done) { this.recheck(id, key, r.result); return undefined; }
                return waitForResult(before.docId).then((x) => this.recheck(id, key, x)); // read again as the document chosen
            })
            .catch((e) => {
                const now = this.row(id);
                if (now && now.state === 'filed') { this.recheck(id, key, { error: 'x' }); return; } // filed, only the check failed
                if (before.key) this.put(id, before.key, before.check || WAIT);
                else fire(this, 'file-put', { key: '', file: this.entry(before, null) });
                this.set(id, { state: before.key ? 'filed' : 'choose', key: before.key, check: before.check, text: before.key ? '' : 'Choose which document this is.' });
                toast(this, 'The document could not be saved', message(e, 'Try again.'), 'error');
            });
    }
    recheck(id, key, res) {
        const r = this.row(id);
        if (r && r.key === key && r.state === 'filed') this.put(id, key, checkOf(res), true);
    }
    /** update: only when the file is still there - the applicant may have removed it meanwhile */
    put(id, key, check, update) {
        this.set(id, { check });
        fire(this, 'file-put', { key, file: this.entry(this.row(id), check), update: !!update });
    }
    entry(r, check) {
        const file = { id: 'bulk-' + r.docId, name: r.name, size: r.size, type: r.type, date: r.date, progress: 100, aiDocId: r.docId };
        if (check && check.state !== 'wait') file.aiCheck = check;
        if (blobs.has(r.id)) blobs.set(file.id, blobs.get(r.id));
        return file;
    }
    inUse(r) { return ((this.uploads || {})[r.key] || []).some((f) => f.id === 'bulk-' + r.docId); }

    /* ---------------- events ---------------- */
    handleSelect(e) {
        const id = e.target.dataset.id, key = e.target.value, r = this.row(id);
        if (key && r && (key !== r.key || !this.inUse(r))) this.file(id, key);
    }
    handleDelete(e) {
        const id = e.currentTarget.dataset.id, r = this.row(id);
        const drop = () => { this.rows = this.rows.filter((x) => x.id !== id); blobs.delete(id); };
        if (!r.docId) { drop(); return; }
        this.set(id, { state: 'filing' });
        discardDocument(r.docId)
            .then(() => { drop(); toast(this, 'File deleted', r.name); })
            .catch((err) => { this.set(id, { state: 'choose' }); toast(this, 'The file could not be deleted', message(err, 'Try again.'), 'error'); });
    }
    clearDone() { this.rows = this.rows.filter((r) => r.state !== 'filed' && r.state !== 'failed'); this.errors = []; }
    handleFiles(e) { this.addFiles(e.target.files); e.target.value = ''; }
    dropKey(e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (this.refs.file) this.refs.file.click(); } }
    dragOver(e) { e.preventDefault(); this.over = true; }
    dragLeave(e) { e.preventDefault(); this.over = false; }
    handleDrop(e) {
        e.preventDefault(); this.over = false;
        if (e.dataTransfer && e.dataTransfer.files.length) this.addFiles(e.dataTransfer.files);
    }
}

function message(e, fallback) { return (e && e.body && e.body.message) || (e && e.message) || fallback; }
function whyAsk(res, guess) {
    if (res.error) return 'The document could not be read automatically. Choose which one it is.';
    if (guess) return 'This may be “' + guess + '”. Choose the document to confirm.';
    if (res.sortedAs) return 'This looks like a document you don’t need to send now. Choose where it goes, or delete it.';
    return (res.documentType ? 'Recognised as “' + res.documentType + '”, which is not on your list. ' : 'Not recognised as a document on your list. ') + 'Choose where it goes, or delete it.';
}

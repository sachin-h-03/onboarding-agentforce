import store from 'c/onbStore';
import submitForReading from '@salesforce/apex/OnbPortalAiController.submitForReading';
import getReadResult from '@salesforce/apex/OnbPortalAiController.getReadResult';
import submitForSorting from '@salesforce/apex/OnbPortalAiController.submitForSorting';
import getUnfiledDocuments from '@salesforce/apex/OnbPortalAiController.getUnfiledDocuments';
import fileDocumentApex from '@salesforce/apex/OnbPortalAiController.fileDocument';
import discardDocumentApex from '@salesforce/apex/OnbPortalAiController.discardDocument';

/**
 * c/onbAiFiles - document reading for the portal (P4).
 *
 * readDocument(kind, file, expectedName) keeps the file on the applicant's request in Salesforce and resolves with the
 * reading result once the background job has read it (OnbPortalAiController / OnbDocumentReader):
 *   { documentId, fields: { key: { value, confidence } }, checks: [{ code, severity, text, blocking }], issues[], error }
 * It rejects with { offline: true } when there is no real request to attach the file to (static build, sample data,
 * internal user) - callers then keep the simulated behaviour.
 *
 * Bulk upload (c-onb-bulk-upload): uploadForSorting → waitForResult → fileDocument; results then also carry sortedAs (the
 * document it was recognised as, or null) and sortConfidence.
 *
 * Photos are shrunk in the browser (longest side 1800 px, JPEG) before upload: smaller and faster, still sharp enough
 * to read. PDFs are sent as they are, up to 3 MB.
 */
export const READABLE = { passport: true, lease: true, flexiAgreement: true, parentLicence: true, goodStanding: true, corpDocs: true };
const MAX_SIDE = 1800;
const MAX_PDF = 3 * 1024 * 1024;
const POLL_MS = 1500;
const POLL_MAX = 45; // ~70 s
const POLL_MAX_BULK = 120; // ~3 min: several files wait for the model together

/** File objects selected in this session, by file id: for the preview only */
export const blobs = new Map();

/** The Salesforce id of the request on screen, or null (sample data, static build). */
export function realRequestId() {
    const app = store.isReal() ? store.getApp() : null;
    return app && app.sfId ? app.sfId : null;
}

export function readDocument(kind, file, expectedName) {
    const requestId = realRequestId();
    if (!requestId || !READABLE[kind]) return Promise.reject({ offline: true });
    return toUpload(file)
        .then((up) => submitForReading({ requestId, kind, fileName: up.name, base64Data: up.base64, expectedName: expectedName || '' }))
        .then((documentId) => poll(documentId, 0, POLL_MAX));
}

/* ---------------- bulk upload ---------------- */
/** Keeps the file on the request; resolves with its document id while it is still being recognised. */
export function uploadForSorting(file) {
    const requestId = realRequestId();
    if (!requestId) return Promise.reject({ offline: true });
    return toUpload(file).then((up) => submitForSorting({ requestId, fileName: up.name, base64Data: up.base64 }));
}
export function waitForResult(documentId) { return poll(documentId, 0, POLL_MAX_BULK); }
/** Files uploaded in bulk earlier and not filed yet: [{ documentId, fileName, done }] */
export function unfiledDocuments() {
    const requestId = realRequestId();
    return requestId ? getUnfiledDocuments({ requestId }) : Promise.resolve([]);
}
/** Files a document under key; resolves with { done, result } (not done: it is being read again as that document). */
export function fileDocument(documentId, key) {
    return fileDocumentApex({ documentId, key }).then((r) => ({ done: r.done, result: r.done ? { ...parse(r.resultJson), documentId } : null }));
}
export function discardDocument(documentId) { return discardDocumentApex({ documentId }); }

function parse(raw) {
    try { return JSON.parse(raw || '{}'); } catch (e) { return { error: 'The result could not be read.' }; }
}

function poll(documentId, n, max) {
    return new Promise((resolve, reject) => {
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        setTimeout(() => {
            getReadResult({ documentId })
                .then((r) => {
                    if (r.done) {
                        resolve({ ...parse(r.resultJson), documentId });
                    } else if (n >= max) {
                        resolve({ documentId, error: 'Reading is taking longer than usual.' });
                    } else {
                        resolve(poll(documentId, n + 1, max));
                    }
                })
                .catch(reject);
        }, POLL_MS);
    });
}

/** { name, base64 } - images shrunk to JPEG, PDFs as they are. */
function toUpload(file) {
    const isImage = /^image\/(jpe?g|png)$/i.test(file.type) || /\.(jpe?g|png)$/i.test(file.name);
    if (!isImage) {
        if (file.size > MAX_PDF) return Promise.reject(new Error('This PDF is larger than 3 MB. Upload a photo or a smaller scan to have it read.'));
        return dataUrl(file).then((url) => ({ name: file.name, base64: url.split(',')[1] }));
    }
    return dataUrl(file).then((url) => new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
            try {
                const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
                const canvas = document.createElement('canvas');
                canvas.width = Math.round(img.naturalWidth * scale);
                canvas.height = Math.round(img.naturalHeight * scale);
                canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
                const jpeg = canvas.toDataURL('image/jpeg', 0.85);
                resolve({ name: file.name.replace(/\.(png|jpe?g)$/i, '') + '.jpg', base64: jpeg.split(',')[1] });
            } catch (e) {
                resolve({ name: file.name, base64: url.split(',')[1] }); // canvas unavailable: send the original
            }
        };
        img.onerror = () => resolve({ name: file.name, base64: url.split(',')[1] });
        img.src = url;
    }));
}

function dataUrl(file) {
    return new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result || ''));
        r.onerror = () => reject(new Error('The file could not be opened.'));
        r.readAsDataURL(file);
    });
}

/** The most serious check of a result: { severity, text, blocking } or null. */
export function worstCheck(res) {
    const order = { critical: 0, warning: 1, info: 2 };
    return ((res && res.checks) || []).slice().sort((a, b) => rank(order, a) - rank(order, b))[0] || null;
}

/** The line shown under a file: { state: ok | warn | bad, text, vals } */
export function checkOf(res) {
    const worst = worstCheck(res);
    let c;
    if (res.error) c = { state: 'warn', text: 'Couldn’t be checked automatically - the reviewer will check it.' };
    else if (worst && worst.severity === 'critical') c = { state: 'bad', text: worst.text };
    else if (worst && worst.severity === 'warning') c = { state: 'warn', text: worst.text };
    else if (res.recognisedOnly) c = { state: 'ok', text: 'Uploaded - the reviewer will check it.' };
    else c = { state: 'ok', text: 'Checked - no problems found.' };
    c.vals = summaryOf(res);
    return c;
}

/** "Tenant: X · Ends: 2027-05-01" - the key values read, for the line under the file. */
function summaryOf(res) {
    const f = (res && res.fields) || {}, v = (k) => (f[k] && f[k].value) || '';
    const parts = [];
    [['tenantName', 'Tenant'], ['companyName', 'Company'], ['endDate', 'Ends'], ['expiryDate', 'Expires'], ['issueDate', 'Issued']].forEach(([k, l]) => { if (v(k)) parts.push(l + ': ' + v(k)); });
    return parts.slice(0, 3).join(' · ');
}
function rank(order, c) { return c && c.severity in order ? order[c.severity] : 3; }

import store from 'c/onbStore';
import submitForReading from '@salesforce/apex/OnbPortalAiController.submitForReading';
import getReadResult from '@salesforce/apex/OnbPortalAiController.getReadResult';

/**
 * c/onbAiFiles - document reading for the portal (P4).
 *
 * readDocument(kind, file, expectedName) keeps the file on the applicant's request in Salesforce and resolves with the
 * reading result once the background job has read it (OnbPortalAiController / OnbDocumentReader):
 *   { documentId, fields: { key: { value, confidence } }, checks: [{ code, severity, text, blocking }], issues[], error }
 * It rejects with { offline: true } when there is no real request to attach the file to (static build, sample data,
 * internal user) - callers then keep the simulated behaviour.
 *
 * Photos are shrunk in the browser (longest side 1800 px, JPEG) before upload: smaller and faster, still sharp enough
 * to read. PDFs are sent as they are, up to 3 MB.
 */
export const READABLE = { passport: true, lease: true, flexiAgreement: true, parentLicence: true, goodStanding: true, corpDocs: true };
const MAX_SIDE = 1800;
const MAX_PDF = 3 * 1024 * 1024;
const POLL_MS = 1500;
const POLL_MAX = 45; // ~70 s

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
        .then((documentId) => poll(documentId, 0));
}

function poll(documentId, n) {
    return new Promise((resolve, reject) => {
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        setTimeout(() => {
            getReadResult({ documentId })
                .then((r) => {
                    if (r.done) {
                        let res = {};
                        try { res = JSON.parse(r.resultJson || '{}'); } catch (e) { res = { error: 'The result could not be read.' }; }
                        resolve({ ...res, documentId });
                    } else if (n >= POLL_MAX) {
                        resolve({ documentId, error: 'Reading is taking longer than usual.' });
                    } else {
                        resolve(poll(documentId, n + 1));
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
function rank(order, c) { return c && c.severity in order ? order[c.severity] : 3; }

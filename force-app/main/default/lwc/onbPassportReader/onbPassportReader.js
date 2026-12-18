import { LightningElement, api } from 'lwc';
import { toast } from 'c/onbUtils';
import { readDocument, realRequestId } from 'c/onbAiFiles';
import { PP_STAGES, PP_FIELDS, PP_SCENARIOS, readPassport, fromReadResult, scenarioFromFile, mrzLines, rejectReason } from 'c/onbPassport';

const cx = (...a) => a.filter(Boolean).join(' ');

/**
 * c-onb-passport-reader - "Start with the passport" panel for a person form (officers), the same flow as adding an
 * owner: upload → read (AI on a real request, demo scenarios elsewhere) → values handed to the form → check.
 *
 * @api who        'officer' | 'owner' - used in the wording
 * @api savedFile  file name of a passport already on file (edit) - shows "Passport on file"
 * @api nameHint   function returning the name typed so far (compared with the passport on a real read)
 * fires passportchange { phase, values: { firstName, lastName, nationality, dob, passport, passportExpiry },
 *                        file, docId, blocking, toCheck }
 */
export default class OnbPassportReader extends LightningElement {
    @api who = 'officer';
    @api nameHint;

    idp = { phase: 'idle' };
    initialised = false;

    @api
    get savedFile() { return this._saved; }
    set savedFile(v) {
        this._saved = v;
        if (!this.initialised && v) this.idp = { phase: 'done', file: v, fields: {}, src: {}, saved: true };
    }
    connectedCallback() { this.initialised = true; }

    /** Settled state, for the form's save check. */
    @api
    get state() { return this.detail(); }

    /* ---------------- view model ---------------- */
    get toCheck() { const s = this.idp.src || {}; return Object.keys(s).filter((k) => s[k] === 'check').length; }
    get vm() {
        const idp = this.idp, src = idp.src || {}, f = idp.fields || {};
        const filled = Object.keys(src).length, check = this.toCheck, toConfirm = Object.keys(src).filter((k) => src[k] === 'filled' || src[k] === 'check').length;
        const vm = {
            idle: idp.phase === 'idle', manual: idp.phase === 'manual', reading: idp.phase === 'reading', done: idp.phase === 'done',
            dropCls: cx('pp-drop', idp.over && 'is-over'), reject: idp.reject || '', file: idp.file, size: idp.size,
            scenarios: PP_SCENARIOS.map((s) => ({ key: s.id, id: s.id, label: s.label, cls: 'pp-chip is-' + s.tone })),
            track: PP_STAGES.map((t, i) => ({ key: 'st' + i, label: t, cls: i < idp.stage ? 'is-done' : i === idp.stage ? 'is-now' : '' })),
            warning: idp.warning ? { ...idp.warning, cls: 'alert alert--' + idp.warning.kind + ' pp-warn' } : null,
            view: !!idp.view, viewLabel: idp.view ? 'Hide passport' : 'View passport', canView: !idp.saved,
            real: !!idp.real, photo: idp.photo || '', showDemo: !realRequestId(), issues: (idp.issues || []).map((t, i) => ({ key: 'i' + i, text: t })),
            sheetTitle: idp.real ? 'PASSPORT · AS READ' : 'PASSPORT · REPUBLIC OF INDIA',
            cardCls: cx('pp-card', idp.warning && idp.warning.blocking ? 'is-bad' : check ? 'is-check' : 'is-ok'),
            intro: 'Upload the photo page and we’ll fill in the name, nationality and passport number. You check them and add the rest.'
        };
        if (vm.done && !idp.saved) {
            const parts = [];
            if (filled) parts.push(filled + ' read');
            if (check) parts.push(check + ' to check');
            vm.headline = filled ? 'Passport read' : 'Passport uploaded';
            vm.summary = parts.join(' · ') || 'Enter the details yourself';
            vm.showConfirmAll = toConfirm > 0 && !(idp.warning && idp.warning.blocking);
            vm.confirmAllLabel = 'Looks right - confirm ' + toConfirm + ' detail' + (toConfirm > 1 ? 's' : '');
        } else if (vm.done) { vm.headline = 'Passport on file'; vm.summary = 'Upload a new one to replace it.'; }
        vm.sheet = PP_FIELDS.map((x) => {
            const r = f[x.k], st = src[x.k];
            return { key: x.k, label: x.label, value: r ? r.raw : '—', cls: cx('pp-sheet__v', !r && 'is-missing', r && st === 'check' && 'is-low'),
                needsCheck: st === 'check', confirmLabel: 'Confirm ' + x.label };
        });
        vm.mrz = Object.keys(f).length && !idp.real ? mrzLines(f).map((l, i) => ({ key: 'm' + i, text: l })) : [];
        vm.hasIssues = vm.issues.length > 0;
        vm.sheetCls = cx('pp-sheet', idp.scenario === 'unreadable' && 'is-blurry');
        return vm;
    }

    /* ---------------- events ---------------- */
    detail() {
        const idp = this.idp, values = {};
        Object.keys(idp.fields || {}).forEach((k) => { values[k] = idp.fields[k].value; });
        return { phase: idp.phase, values, file: idp.phase === 'done' ? idp.file || '' : '', docId: idp.docId || '',
            blocking: !!(idp.warning && idp.warning.blocking), toCheck: this.toCheck, saved: !!idp.saved };
    }
    emit(withValues) {
        const d = this.detail();
        if (!withValues) d.values = {};
        this.dispatchEvent(new CustomEvent('passportchange', { detail: d }));
    }
    set(next, withValues) { this.idp = next; this.emit(withValues); }

    handleClick(e) {
        const t = e.target.closest('button, [data-pp-pick]');
        if (!t) return;
        const ds = t.dataset, idp = this.idp;
        if (ds.ppScenario) this.simulate(ds.ppScenario, { name: 'passport_' + ds.ppScenario + '.jpg', size: 1.4 });
        else if (ds.ppPick !== undefined) { const inp = this.template.querySelector('input[data-pp-file]'); if (inp) inp.click(); }
        else if (ds.ppManual !== undefined) this.set({ phase: 'manual' });
        else if (ds.ppUpload !== undefined || ds.ppRemove !== undefined) this.set({ phase: 'idle' });
        else if (ds.ppView !== undefined) this.idp = { ...idp, view: !idp.view };
        else if (ds.ppConfirm) this.set({ ...idp, src: { ...idp.src, [ds.ppConfirm]: 'confirmed' } });
        else if (ds.ppConfirmAll !== undefined) {
            const src = { ...idp.src };
            Object.keys(src).forEach((k) => { if (src[k] === 'check' || src[k] === 'filled') src[k] = 'confirmed'; });
            this.set({ ...idp, src });
        }
    }
    handleFile(e) { const t = e.target, file = t.files && t.files[0]; t.value = ''; if (file) this.fromFile(file); }
    handleDrop(e) { e.preventDefault(); const f = e.dataTransfer && e.dataTransfer.files[0]; this.idp = { ...this.idp, over: false }; if (f) this.fromFile(f); }
    handleOver(e) { e.preventDefault(); if (!this.idp.over) this.idp = { ...this.idp, over: true }; }
    handleLeave() { if (this.idp.over) this.idp = { ...this.idp, over: false }; }

    /* ---------------- reading ---------------- */
    fromFile(file) {
        const reject = rejectReason(file), mb = file.size / 1048576;
        if (reject) { this.idp = { phase: 'idle', reject }; return; }
        if (realRequestId()) this.readReal(file, mb);
        else this.simulate(scenarioFromFile(file.name), { name: file.name, size: mb });
    }
    readReal(file, mb) {
        const hint = typeof this.nameHint === 'function' ? this.nameHint() : this.nameHint;
        let photo = '';
        try { if (/^image\//.test(file.type)) photo = URL.createObjectURL(file); } catch (e) { photo = ''; }
        const idp = { phase: 'reading', stage: 0, file: file.name, size: (Math.round(mb * 10) / 10 || 0.1) + ' MB', scenario: 'real', real: true, photo, src: {}, fields: {} };
        this.set(idp);
        const alive = () => this.idp.file === idp.file && this.idp.real && this.idp.phase === 'reading';
        const tick = () => {
            if (!alive()) return;
            if (this.idp.stage < PP_STAGES.length - 2) this.idp = { ...this.idp, stage: this.idp.stage + 1 };
            // eslint-disable-next-line @lwc/lwc/no-async-operation
            setTimeout(tick, 1400);
        };
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        setTimeout(tick, 900);
        readDocument('passport', file, String(hint || '').trim())
            .then((res) => { if (alive()) this.applyReal(res); })
            .catch((err) => {
                if (!alive()) return;
                if (err && err.offline) { this.simulate(scenarioFromFile(file.name), { name: file.name, size: mb }); return; }
                this.applyReal({ error: (err && err.body && err.body.message) || (err && err.message) || 'The passport could not be read.' });
            });
    }
    applyReal(res) {
        const r = fromReadResult(res);
        this.set({ ...this.idp, phase: 'done', stage: PP_STAGES.length, fields: r.fields, src: r.src, warning: r.warning, docId: r.docId, issues: r.issues,
            view: !!r.warning || Object.values(r.src).includes('check') }, true);
        this.announce();
    }
    simulate(scn, file) {
        const idp = { phase: 'reading', stage: 0, file: file.name, size: (Math.round(file.size * 10) / 10 || 0.1) + ' MB', scenario: scn, src: {}, fields: {} };
        this.set(idp);
        const tick = () => {
            if (this.idp.file !== idp.file || this.idp.scenario !== scn || this.idp.phase !== 'reading') return; // replaced meanwhile
            const stage = this.idp.stage + 1;
            if (stage < PP_STAGES.length) {
                this.idp = { ...this.idp, stage };
                // eslint-disable-next-line @lwc/lwc/no-async-operation
                setTimeout(tick, 550);
                return;
            }
            const r = readPassport(scn, this.who), src = {};
            Object.keys(r.fields).forEach((k) => { src[k] = r.fields[k].low ? 'check' : 'filled'; });
            this.set({ ...this.idp, phase: 'done', stage, fields: r.fields, warning: r.warning, src, view: !!r.warning || Object.values(src).includes('check') }, true);
            this.announce();
        };
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        setTimeout(tick, 550);
    }
    announce() {
        const n = Object.keys(this.idp.src || {}).length;
        if (n) toast(this, n + ' details read from the passport', 'Check them against the passport, then add the remaining details.', 'info');
    }
}

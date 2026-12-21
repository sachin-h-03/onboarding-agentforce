import { LightningElement, api } from 'lwc';
import { allFields, visible, optionsFor, lastResubmitted, stepRecords, RECORD_TYPES } from 'c/onbEngine';
import { STATUS, RETURNED_STATUSES } from 'c/onbContentConfig';
import { STAGE_INFO, NAME_APPROVAL } from 'c/onbServiceConfig';
import { isStage2 } from 'c/onbRules';
import { todayIso } from 'c/onbDummyData';
import { fire, fmtDate, syncTextareas } from 'c/onbUtils';
import { returnOptions, suggestItem, suggestComment } from 'c/onbFindingTargets';

/* Steps the Authority cannot send back: they set up the journey, or are the submission itself. */
const NOT_RETURNABLE = ['drivers', 'review', 'payment', 'resubmit'];
/* Statuses in which the application is with the Authority and can be returned */
const REVIEWABLE = ['Under review'].concat(RETURNED_STATUSES);
const TEAMS = ['Registration team', 'Compliance team', 'Licensing team'];
const DUE_DAYS = [5, 7, 10, 14];
const REASONS = {
    field: ['Does not match the supporting document', 'Incomplete or unclear', 'Not acceptable as entered'],
    doc: ['Signature missing', 'Notary stamp missing', 'Copy is illegible or incomplete', 'Expired or out of date', 'Wrong document uploaded'],
    step: ['Information is inconsistent', 'Details are missing', 'Needs to be restructured'],
    record: ['Identity could not be verified', 'Details do not match the passport', 'Sanctions / PEP screening needs more information']
};
/* What the officer confirms before approving each stage */
const CHECKS = {
    1: [{ key: 'names', label: 'Proposed names checked against the register and naming rules' }, { key: 'officers', label: 'Officers’ identities verified' },
        { key: 'shareholders', label: 'Shareholders and share capital verified' }, { key: 'ubo', label: 'Ultimate beneficial owners verified (incl. sanctions / PEP screening)' },
        { key: 'payment', label: 'NER fee payment received' }],
    2: [{ key: 'generated', label: 'Generated documents signed by the right people and notarised' }, { key: 'supporting', label: 'Supporting documents complete and valid' },
        { key: 'match', label: 'Documents match the details approved in Stage 1' }]
};
const DEFAULT_SUMMARY = 'Thanks for your application. A few items need correcting before we can continue. Only these items are open - everything else stays as you submitted it.';

function addDays(iso, n) { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }

/**
 * c-onb-review-console - simulated INTERNAL user (Authority case officer) view.
 * Lets the officer pick exactly what goes back to the applicant for correction - whole sections,
 * single fields or single documents - with a comment for each, then returns the application.
 * Builds the same `correction` object the applicant's correction journey already understands
 * ({ items: [{ id, step, scope:'step' | fields:[] | docs:[], title, comment }] }), so only the
 * chosen items are opened for the applicant (Journey.correctionDef).
 *
 * Same officer view as the MCFZ Business Portal (business/s, js/sr-authority.js).
 *
 * @api app         store.getApp()
 * @api appData     the submitted application data
 * @api definition  the submitted journey, already resolved (Journey.S.origDef in read-only mode)
 * @api backend     true on the Salesforce record page (c-onb-officer-review): decisions are saved to Salesforce,
 *                  no simulation wording, and picks stay until the parent calls clearSelection() after the save
 * @api busy        a decision is being saved - the decision buttons are disabled
 * fires onbaction: officer-return { correction } · officer-under-review · officer-payment-received ·
 *                  officer-approve-1 / officer-approve-2 { team, checks, name } · act-as { value: 'applicant' }
 *
 * Review copilot (record page only): findings marked "Return to applicant" come in through syncFindings() and are picked
 * here with a comment, exactly like items the officer ticks. The picks stay the single source: the copilot shows and
 * edits the same item and comment.
 * fires findingsstate { available, options, links, ... }  whenever what the copilot shows changes
 *       findingsremoved { ids }                           the officer unticked an item that came from findings
 *       findingfocus { id }                               the officer opens a finding that has no item yet
 */
export default class OnbReviewConsole extends LightningElement {
    @api app = {};
    @api appData = {};
    @api definition;
    @api backend = false;
    @api busy = false;

    /** After the parent saved a decision: start from a clean selection. */
    @api clearSelection() { this.sel = {}; this.links = {}; this.tried = false; this.checks = {}; this.nameKey = ''; this.approveTried = false; }

    sel = {};           // id → { on, comment, manual: ticked here, not only by a finding }
    links = {};         // copilot finding id → { item: id in sel or '' (not chosen yet), text: its comment, title }
    lastState = '';     // what the copilot was told last
    team = TEAMS[0];
    dueDays = 14;
    summary = DEFAULT_SUMMARY;
    tried = false;      // the officer pressed "Return" - show what is missing
    collapsed = {};     // step key → true
    changedOnly = false; // show only what changed in the latest resubmitted round
    logOpen = {};       // correction log round no → details shown
    mode = 'return';    // 'return' (send items back) | 'approve' (approve the stage)
    checks = {};        // approval checklist
    nameKey = '';       // proposed name to approve and reserve (Stage 1)
    approveTried = false;
    recOpen = {};       // record id → expanded

    /* ---------------- what changed in the latest resubmission (correction log) ---------------- */
    get lastRound() { return lastResubmitted(this.app); }
    /** step → { items, fields: { name: change }, docs: { key: change }, other: [change], notes: [text] } */
    get changeIndex() {
        const r = this.lastRound, idx = {};
        if (!r) return idx;
        (r.items || []).forEach((it) => {
            const e = idx[it.step] || (idx[it.step] = { changed: 0, noted: 0, fields: {}, docs: {}, rec: {}, other: [], notes: [] });
            if (it.outcome === 'changed') e.changed++;
            if (it.note) { e.noted++; e.notes.push({ key: it.id, title: it.title, text: it.note }); }
            (it.changes || []).forEach((c, i) => {
                if (it.record && (c.field || c.doc)) e.rec[it.record.id + ':' + (c.field || c.doc)] = c;
                else if (c.kind === 'diff' && c.field && !c.who) e.fields[c.field] = c;
                else if (c.kind === 'file' && c.doc) e.docs[c.doc] = c;
                else e.other.push({ key: it.id + '-' + i, text: (c.who ? c.who + ' · ' : '') + c.label, from: c.from, to: c.to, hasDiff: !!(c.from || c.to) });
            });
            // an item answered with a note only: mark its fields / documents as reviewed-without-change
            if (it.outcome === 'note') {
                if (it.record) (it.fields || []).forEach((f) => { e.rec[it.record.id + ':' + f] = e.rec[it.record.id + ':' + f] || { note: true }; });
                else { (it.fields || []).forEach((f) => { e.fields[f] = e.fields[f] || { note: true }; }); (it.docs || []).forEach((k) => { e.docs[k] = e.docs[k] || { note: true }; }); }
            }
        });
        return idx;
    }
    get changeBanner() {
        const r = this.lastRound;
        if (!r) return null;
        const n = (r.items || []).length, ch = (r.items || []).filter((x) => x.outcome === 'changed').length, nt = (r.items || []).filter((x) => x.note).length;
        return { title: 'Resubmitted on ' + fmtDate(r.resubmittedOn) + ' after ' + r.label,
            text: ch + ' of ' + n + ' item' + (n > 1 ? 's' : '') + ' changed' + (nt ? ' · ' + nt + ' note' + (nt > 1 ? 's' : '') + ' from the applicant' : '') + '. Changed fields and documents are marked below with the value before.' };
    }
    get changedOnlyLabel() { return this.changedOnly ? 'Show everything' : 'Show changed only'; }
    toggleChangedOnly() { this.changedOnly = !this.changedOnly; if (this.changedOnly) this.collapsed = {}; }

    /* ---------------- correction log: every round the Authority sent back ---------------- */
    get log() {
        return (this.app.corrections || []).slice().reverse().map((r) => {
            const open = !!this.logOpen[r.no], done = r.status === 'resubmitted';
            return {
                key: 'r' + r.no, no: String(r.no), label: r.label, open, expanded: String(open), icon: open ? 'chevron-down' : 'chevron-right',
                badge: (r.stage === 2 ? 'Stage 2 · ' : 'Stage 1 · ') + (done ? 'Resubmitted' : 'With the applicant'), badgeCls: 'badge badge--' + (done ? 'success' : 'warning'),
                meta: 'Returned ' + fmtDate(r.returnedOn) + ' by the ' + r.officer + (done ? ' · resubmitted ' + fmtDate(r.resubmittedOn) : ' · due ' + fmtDate(r.dueBy)),
                items: (r.items || []).map((it) => ({
                    key: r.no + '-' + it.id, title: it.title, comment: it.comment, who: it.record ? it.record.name : '',
                    outcome: !done ? '' : it.outcome === 'changed' ? 'Changed' : it.outcome === 'note' ? 'No change · note' : 'No change',
                    outcomeCls: 'badge badge--' + (it.outcome === 'changed' ? 'success' : it.outcome === 'note' ? 'info' : 'neutral'),
                    changes: (it.changes || []).map((c, i) => ({ key: r.no + '-' + it.id + '-' + i, text: (c.who ? c.who + ' · ' : '') + c.label, from: c.from, to: c.to, hasDiff: !!(c.from || c.to) })),
                    note: it.note || ''
                }))
            };
        });
    }
    get hasLog() { return (this.app.corrections || []).length > 0; }
    toggleLog(e) { const k = e.currentTarget.dataset.no; this.logOpen = Object.assign({}, this.logOpen, { [k]: !this.logOpen[k] }); }

    renderedCallback() { syncTextareas(this.template); this.publishFindings(); }

    /* ---------------- application ---------------- */
    get status() { return (this.app && this.app.status) || ''; }
    get srNo() { return this.app.srNo || this.app.id; }
    get stage() { return this.app.stage || 1; }
    get stageInfo() { return STAGE_INFO[this.stage]; }
    get stageLabel() { return this.stageInfo.label; }
    get blocked() {
        const s = this.status;
        if (REVIEWABLE.indexOf(s) > -1) return null;
        if (this.backend) return this.backendBlocked(s);
        if (s === 'Draft') return { title: 'Nothing to review yet', text: 'Stage 1 is still a draft, so there is nothing for the Authority to check. Put the demonstration application under review to try the officer flow.' };
        if (s === 'Documents required') return { title: 'Stage 1 approved - waiting for Stage 2', text: 'The applicant is preparing their Stage 2 documents. Switch to the applicant view to complete Stage 2, or choose the scenario “Stage 2 · Under final review”.' };
        if (s === 'Payment under verification') return { title: 'Bank transfer to verify', text: 'The applicant has sent proof of a bank transfer for the additional Stage 1 fee. Once the payment is matched, the Stage 1 review continues and you can approve or return items.', btnLabel: 'Confirm payment received & resume review', icon: 'check-circle', act: 'officer-payment-received' };
        if (s === 'Returned for payment') return { title: 'Waiting for the additional fee', text: 'An additional Stage 1 fee is due from the applicant. The review continues once it is paid. Switch to the applicant view to pay, or simulate the payment here.', btnLabel: 'Simulate payment received & resume review', icon: 'check-circle', act: 'officer-payment-received' };
        return { title: 'Nothing to review right now', text: 'The application is "' + s + '". Items can only be returned or approved while the application is under review.' };
    }
    get hasActiveCorrection() { return RETURNED_STATUSES.indexOf(this.status) > -1 && !!(this.app.correction && this.app.correction.items); }
    get activeCount() { return this.hasActiveCorrection ? this.app.correction.items.length : 0; }
    get statusBadge() { return 'badge badge--' + (STATUS[this.status] || 'neutral'); }
    get submittedOn() { return this.app.submittedOn ? fmtDate(this.app.submittedOn) : ''; }
    get applicant() { const a = this.app.nameApproval; return (a && a.approved && a.approved.en) || this.appData.name1En || this.app.applicant || '-'; }

    /* ---------------- the submitted journey ---------------- */
    /* Only the stage under review can be returned: Stage 1 details, or Stage 2 documents */
    get steps() {
        if (!this.definition) return [];
        const two = this.stage === 2;
        return this.definition.steps.filter((st) => NOT_RETURNABLE.indexOf(st.type) < 0 && (two ? isStage2(st) : !isStage2(st)));
    }
    get stageNote() {
        return this.stage === 2 ? 'Stage 1 was approved' + (this.app.stage1 ? ' on ' + fmtDate(this.app.stage1.approvedOn) : '') + ' and is closed - only the Stage 2 documents can be returned.'
            : 'Stage 1 review: approve the name and verify the people. Documents are not part of Stage 1 - they come in Stage 2.';
    }
    get sections() { return this.buildSections(this.changedOnly); }
    /** onlyChanged → just the sections / rows the latest resubmission changed (plus anything picked) */
    buildSections(onlyChanged) {
        const d = this.appData || {}, idx = this.changeIndex, r = this.lastRound;
        const mark = (c) => (!c ? {} : c.note ? { changed: true, changedText: 'Not changed · applicant replied', changedCls: 'rc-chg is-note', was: '' }
            : { changed: true, changedText: 'Changed in ' + r.label, changedCls: 'rc-chg', was: c.from && c.from !== '—' ? 'Was: ' + c.from : 'Was: empty' });
        return this.steps.map((st) => {
            const sid = 's:' + st.key, whole = this.isOn(sid), open = !this.collapsed[st.key], ch = idx[st.key];
            let rows = [], summary = '';
            if (st.type === 'form') {
                rows = allFields(st).filter((f) => f.type !== 'static' && !f.readOnly && visible(f, d))
                    .map((f) => this.row('f:' + st.key + ':' + f.name, f.label, this.fmtField(f, d), 'field', whole, mark(ch && ch.fields[f.name])));
            } else if (st.type === 'documents' || st.type === 'doc-generation') {
                rows = (st.uploads || []).map((u) => {
                    const files = (d.uploads && d.uploads[u.key]) || [];
                    return this.row('d:' + st.key + ':' + u.key, u.label, files.length ? files.map((x) => x.name).join(', ') : 'No file uploaded', 'doc', whole, Object.assign({ isDoc: true, missing: !files.length, optional: !u.required }, mark(ch && ch.docs[u.key])));
                });
            } else summary = this.summaryOf(st, d);
            let records = [];
            if (RECORD_TYPES.indexOf(st.type) > -1) records = this.recordsOf(st, d, whole, ch, mark, onlyChanged);
            if (onlyChanged) rows = rows.filter((x) => x.changed || x.checked);
            const picked = rows.filter((r2) => r2.checked).length + records.reduce((a, rc) => a + (rc.whole.checked ? 1 : 0) + rc.rows.filter((x) => x.checked).length, 0);
            const changeBadge = !ch ? '' : ch.changed ? 'Changed in ' + r.label : 'Replied · not changed';
            const count = whole ? 'Whole section' : picked ? picked + ' selected' : '';
            return {
                key: st.key, num: st.numLabel || '', title: st.title, desc: st.desc, type: st.type,
                cls: 'rc-sec' + (whole ? ' is-whole' : picked ? ' is-partial' : '') + (ch ? ' has-changes' : ''),
                hasChanges: !!ch, changeBadge, changeBadgeCls: 'badge badge--' + (ch && ch.changed ? 'success' : 'info'),
                changeList: ch ? ch.other : [], hasChangeList: !!(ch && ch.other.length), notes: ch ? ch.notes : [], hasNotes: !!(ch && ch.notes.length),
                whole: this.row(sid, 'Return the whole section', '', 'step', false),
                rows, hasRows: rows.length > 0, summary, count, hasCount: !!count, open,
                records, hasRecords: records.length > 0, recordsLabel: 'Or choose a record - then the whole record, or single fields and documents of it',
                uboNote: st.type === 'ubo' ? 'Beneficial owners identified from the ownership structure are verified - and returned - under Share Capital & Ownership (their records live there).' : '',
                toggleIcon: open ? 'chevron-down' : 'chevron-right', toggleLabel: (open ? 'Collapse ' : 'Expand ') + st.title,
                rowsLabel: st.type === 'documents' || st.type === 'doc-generation' ? 'Or choose documents' : 'Or choose fields',
                wholeHint: st.type === 'form' || st.type === 'documents' || st.type === 'doc-generation' ? 'Opens every ' + (st.type === 'form' ? 'field' : 'document') + ' in this section.'
                    : records.length ? 'Opens the whole section - every record, and adding or removing records.' : 'This section is corrected as a whole.'
            };
        }).filter((sec) => !onlyChanged || sec.hasChanges || sec.count);
    }
    /** Records of a multi-record section, each with "whole record" + its fields and documents */
    recordsOf(st, d, inWhole, ch, mark, onlyChanged) {
        return stepRecords(st, d).map((rec) => {
            const rid = 'r:' + st.key + ':' + rec.id, recWhole = this.isOn(rid), covered = inWhole || recWhole, cmark = (k) => mark(ch && ch.rec[rec.id + ':' + k]);
            let rows = rec.fields.filter((f) => visible(f, rec.values)).map((f) => this.row('rf:' + st.key + ':' + rec.id + ':' + f.name, f.label, this.fmtField(f, rec.values), 'field', covered, cmark(f.name)));
            rows = rows.concat(rec.docs.map((x) => {
                const files = (d.uploads && d.uploads[x.key]) || [];
                return this.row('rd:' + st.key + ':' + rec.id + ':' + x.key, x.label, files.length ? files.map((f) => f.name).join(', ') : 'No file uploaded', 'doc', covered, Object.assign({ isDoc: true, missing: !files.length }, cmark(x.key)));
            }));
            if (onlyChanged) rows = rows.filter((x) => x.changed || x.checked);
            const n = rows.filter((x) => x.checked).length, open = !!this.recOpen[rec.id] || n > 0 || (onlyChanged && rows.length > 0);
            const changedN = rows.filter((x) => x.changed).length;
            return { key: rec.id, id: rec.id, name: rec.name, kind: rec.kindLabel, icon: rec.icon, step: st.key, open, expanded: String(open), toggleIcon: open ? 'chevron-down' : 'chevron-right',
                whole: this.row(rid, rec.name, '', 'record', inWhole), rows, hasRows: rows.length > 0,
                count: recWhole ? 'Whole record' : n ? n + ' selected' : '', hasCount: recWhole || n > 0, changedText: changedN ? changedN + ' changed' : '',
                cls: 'rc-rec' + (recWhole ? ' is-whole' : n ? ' is-partial' : '') };
        }).filter((r) => !onlyChanged || r.hasRows || r.hasCount);
    }
    toggleRec(e) { const k = e.currentTarget.dataset.rec; this.recOpen = Object.assign({}, this.recOpen, { [k]: !this.recOpen[k] }); }
    row(id, label, value, kind, inWhole, extra) {
        const s = this.sel[id] || {}, on = !!s.on, missing = on && this.tried && !this.okComment(s.comment);
        return Object.assign({
            id, key: id, label, value, kind, fromFinding: on && this.linkedTo(id).length > 0, on: on || inWhole, checked: on, disabled: inWhole, inWhole,
            cls: 'rc-row' + (on ? ' is-on' : '') + (inWhole ? ' is-covered' : ''),
            comment: s.comment || '', showComment: on, commentId: 'rc-c-' + id.replace(/[^a-z0-9]/gi, '-'),
            commentCls: 'field rc-comment' + (missing ? ' has-error' : ''), error: missing,
            reasons: (REASONS[kind] || []).map((r) => ({ key: id + r, text: r, id })),
            aria: (kind === 'step' ? 'Return the whole section ' : kind === 'record' ? 'Return the whole record ' : 'Send back for correction: ') + label
        }, extra || {});
    }
    fmtField(f, d) {
        const v = d[f.name];
        if (f.type === 'activities') return (v || []).map((a) => (a === d.mainActivity ? a + ' (main)' : a)).join(', ') || '-';
        if (f.type === 'phone') return v ? ((f.dialField && d[f.dialField]) || '') + ' ' + v : '-';
        if (f.type === 'checkbox') return v ? 'Yes' : 'No';
        if (f.type === 'date') return v ? fmtDate(v) : '-';
        if (f.type === 'select' || f.type === 'radio') {
            const o = optionsFor(f, d).filter((x) => x.v === v)[0];
            return v ? (o && (o.l || o.label)) || String(v) : '-';
        }
        if (Array.isArray(v)) return v.join(', ') || '-';
        return v == null || v === '' ? '-' : String(v);
    }
    summaryOf(st, d) {
        if (st.type === 'officers') return (d.officers || []).map((o) => o.name + ' - ' + (o.roles || []).join(', ')).join(' · ') || 'No officers';
        if (st.type === 'share-capital') {
            const o = d.ownership, holders = o && o.rows ? o.rows.filter((r) => r.parentId && r.kind !== 'company').length : 0;
            return o && o.classes ? o.classes.length + ' share class' + (o.classes.length > 1 ? 'es' : '') + ' · ' + holders + ' shareholder' + (holders === 1 ? '' : 's') : 'No ownership structure';
        }
        if (st.type === 'ubo') return d.uboConfirmed ? 'UBO declaration confirmed by the applicant' : 'UBO declaration not confirmed';
        if (st.type === 'doc-generation') {
            const g = d.docGen, n = g ? g.docs.filter((x) => ((d.uploads || {})[x.key] || []).length).length : 0;
            return g ? n + ' of ' + g.docs.length + ' signed and notarised documents uploaded' : 'No documents generated';
        }
        return st.desc || '';
    }

    /* ---------------- selection ---------------- */
    isOn(id) { return !!(this.sel[id] && this.sel[id].on); }
    okComment(c) { return !!c && c.trim().length >= 5; }
    setSel(id, patch) { this.sel = Object.assign({}, this.sel, { [id]: Object.assign({}, this.sel[id] || {}, patch) }); }
    handleCheck(e) {
        const id = e.target.dataset.id, on = e.target.checked;
        if (on) { this.select(id, true); this.mode = 'return'; } else { this.setSel(id, { on: false, manual: false }); this.dropLinks(this.linkedTo(id)); }
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        if (on) requestAnimationFrame(() => { const t = this.template.querySelector('[data-comment="' + id + '"]'); if (t) t.focus({ preventScroll: true }); });
    }
    /** Pick an item. It covers the items inside it: their own picks are cleared, comments of copilot findings move up. */
    select(id, manual) {
        const p = id.split(':'), next = Object.assign({}, this.sel), links = Object.assign({}, this.links);
        let comment = (next[id] && next[id].comment) || '';
        Object.keys(next).forEach((k) => {
            const q = k.split(':');
            const inside = (p[0] === 's' && q[0] !== 's' && q[1] === p[1]) || (p[0] === 'r' && (q[0] === 'rf' || q[0] === 'rd') && q[1] === p[1] && q[2] === p[2]);
            if (!inside) return;
            const moved = this.linkedTo(k);
            moved.forEach((f) => { links[f] = Object.assign({}, links[f], { item: id }); });
            if (moved.length && next[k].on) comment = this.joinComments(comment, next[k].comment);
            delete next[k];
        });
        next[id] = { on: true, comment, manual };
        this.sel = next;
        this.links = links;
    }
    handleComment(e) { this.setSel(e.target.dataset.id, { comment: e.target.value }); }
    handleReason(e) {
        const id = e.currentTarget.dataset.id, r = e.currentTarget.dataset.reason, cur = (this.sel[id] && this.sel[id].comment) || '';
        const text = cur.trim() ? cur.trim().replace(/[.]?$/, '. ') + r + '.' : r + '.';
        this.setSel(id, { comment: text });
        const ta = this.template.querySelector('textarea[data-comment="' + id + '"]');
        if (ta) ta.value = text; // also when the box still has focus (Safari keeps it on button clicks)
    }
    toggleSection(e) { const k = e.currentTarget.dataset.key; this.collapsed = Object.assign({}, this.collapsed, { [k]: !this.collapsed[k] }); }
    expandAll() { this.collapsed = {}; }
    collapseAll() { const c = {}; this.steps.forEach((s) => { c[s.key] = true; }); this.collapsed = c; }
    clearAll() { this.sel = {}; this.tried = false; this.dropLinks(Object.keys(this.links)); }

    /* ---------------- findings of the review copilot ---------------- */
    /**
     * The findings the officer marked "Return to applicant" (all of them, every time): new ones are picked, the ones no
     * longer in the list are taken out again. finding: { id, key, source, title, explanation, requirementKey, documentId,
     * item, comment } - item and comment as saved earlier, if any.
     */
    @api syncFindings(findings) {
        const list = findings || [], keep = list.map((f) => f.id);
        Object.keys(this.links).filter((id) => keep.indexOf(id) < 0).forEach((id) => this.unlink(id));
        const fresh = list.filter((f) => !this.links[f.id]);
        if (!fresh.length) return;
        const options = this.findingOptions;
        fresh.forEach((f) => {
            const saved = f.item && options.some((o) => o.value === f.item) ? f.item : '';
            this.link(f.id, f.title, saved || suggestItem(f, options, this.appData), f.comment || suggestComment(f));
        });
        this.mode = 'return';
    }
    /** The officer chose another item for a finding in the copilot; a comment that is only this finding's moves along */
    @api setFindingItem(id, item) {
        const l = this.links[id];
        if (!l || l.item === item) return;
        const s = this.sel[l.item], own = s && !s.manual && this.linkedTo(l.item).length === 1;
        this.unlink(id);
        this.link(id, l.title, item, own ? s.comment : l.text);
        this.mode = 'return';
    }
    @api setFindingComment(id, comment) {
        const l = this.links[id];
        if (!l) return;
        if (l.item) this.setSel(l.item, { comment });
        else this.links = Object.assign({}, this.links, { [id]: Object.assign({}, l, { text: comment }) });
    }
    /** Bring the correction request into view */
    @api showRequest() {
        this.mode = 'return';
        const el = this.template.querySelector('.rc-side') || this.template.querySelector('.rc-empty');
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    link(id, title, item, text) {
        // inside a section that goes back as a whole: the finding joins that pick
        const whole = item ? 's:' + item.split(':')[1] : '', target = item && this.isOn(whole) ? whole : item;
        if (target) {
            const was = this.isOn(target) ? this.sel[target] : null;
            if (!was) { this.select(target, false); this.setSel(target, { comment: this.joinComments(this.sel[target].comment, text) }); }
            else this.setSel(target, { comment: this.joinComments(was.comment, text) });
            this.collapsed = Object.assign({}, this.collapsed, { [target.split(':')[1]]: false });
        }
        this.links = Object.assign({}, this.links, { [id]: { item: target || '', text: text || '', title } });
    }
    unlink(id) {
        const l = this.links[id], next = Object.assign({}, this.links);
        delete next[id];
        this.links = next;
        const s = l && l.item && this.sel[l.item];
        if (!s) return;
        if (!s.manual && !this.linkedTo(l.item).length) { const sel = Object.assign({}, this.sel); delete sel[l.item]; this.sel = sel; return; }
        // the item stays (ticked by the officer, or another finding): only this finding's own words go
        if (l.text) this.setSel(l.item, { comment: (s.comment || '').replace(l.text, '').replace(/\n{2,}/g, '\n').trim() });
    }
    /** The officer took these findings out of the return in this screen */
    dropLinks(ids) {
        if (!ids.length) return;
        const next = Object.assign({}, this.links);
        ids.forEach((id) => { delete next[id]; });
        this.links = next;
        this.dispatchEvent(new CustomEvent('findingsremoved', { detail: { ids } }));
    }
    linkedTo(item) { return Object.keys(this.links).filter((id) => this.links[id].item === item); }
    joinComments(a, b) {
        const x = (a || '').trim(), y = (b || '').trim();
        return !y || x.includes(y) ? x : !x || y.includes(x) ? y : x + '\n' + y;
    }
    get findingOptions() { return returnOptions(this.buildSections(false)); }
    get unassigned() { return Object.keys(this.links).filter((id) => !this.links[id].item).map((id) => ({ key: id, id, title: this.links[id].title })); }
    get hasUnassigned() { return this.unassigned.length > 0; }
    openFinding(e) { this.dispatchEvent(new CustomEvent('findingfocus', { detail: { id: e.currentTarget.dataset.id } })); }

    /** Tell the copilot what each finding looks like in the request - only when that changed */
    publishFindings() {
        if (!this.backend) return;
        const blocked = this.blocked, state = { available: !blocked, reason: blocked ? blocked.title : '', replaces: this.hasActiveCorrection, stage: this.stage, options: [], links: {}, total: 0, missing: 0 };
        if (!blocked) {
            const picked = this.picked, options = this.findingOptions;
            state.options = options.map((o) => ({ value: o.value, label: o.label, group: o.group }));
            state.total = picked.length;
            state.missing = this.missingComments;
            Object.keys(this.links).forEach((id) => {
                const l = this.links[id], s = l.item ? this.sel[l.item] : null;
                state.links[id] = { item: l.item, comment: s ? s.comment || '' : l.text, ok: !!s && this.okComment(s.comment),
                    sharedWith: l.item ? this.linkedTo(l.item).filter((x) => x !== id).map((x) => this.links[x].title) : [] };
            });
        }
        const json = JSON.stringify(state);
        if (json === this.lastState) return;
        this.lastState = json;
        this.dispatchEvent(new CustomEvent('findingsstate', { detail: JSON.parse(json) }));
    }

    /* ---------------- the correction request ---------------- */
    get picked() {
        const out = [];
        this.buildSections(false).forEach((sec) => { // the request holds every pick, whatever the filter shows
            if (sec.whole.checked) { out.push({ ...sec.whole, kindLabel: 'Section', title: sec.title, step: sec.key, icon: 'layers' }); return; }
            sec.rows.filter((r) => r.checked).forEach((r) => out.push({ ...r, kindLabel: r.kind === 'doc' ? 'Document' : 'Field', title: r.label, where: sec.title, step: sec.key, icon: r.kind === 'doc' ? 'file-text' : 'edit' }));
            sec.records.forEach((rc) => {
                const record = { id: rc.id, name: rc.name, kindLabel: rc.kind };
                if (rc.whole.checked) { out.push({ ...rc.whole, kindLabel: 'Record', title: rc.name, where: sec.title, step: sec.key, icon: rc.icon, record }); return; }
                rc.rows.filter((r) => r.checked).forEach((r) => out.push({ ...r, kindLabel: r.kind === 'doc' ? 'Record document' : 'Record field', title: rc.name + ' - ' + r.label, where: sec.title + ' › ' + rc.name, step: sec.key, icon: r.kind === 'doc' ? 'file-text' : 'edit', record }));
            });
        });
        return out;
    }
    get pickedList() {
        return this.picked.map((p) => ({ key: p.id, id: p.id, title: p.title, where: p.where || '', kindLabel: p.kindLabel, icon: p.icon, step: p.step,
            fromFinding: p.fromFinding,
            cls: 'rc-pick' + (this.okComment(p.comment) ? '' : ' is-missing'), note: this.okComment(p.comment) ? p.comment : 'Comment needed' }));
    }
    get counts() {
        const p = this.picked, n = (k) => p.filter((x) => x.kindLabel === k).length;
        return { sections: n('Section'), fields: n('Field'), docs: n('Document'), total: p.length };
    }
    get hasPicked() { return this.picked.length > 0; }
    get countText() {
        const c = this.counts, parts = [], rec = this.picked.filter((x) => /^Record/.test(x.kindLabel)).length;
        if (c.sections) parts.push(c.sections + ' section' + (c.sections > 1 ? 's' : ''));
        if (rec) parts.push(rec + ' record item' + (rec > 1 ? 's' : ''));
        if (c.fields) parts.push(c.fields + ' field' + (c.fields > 1 ? 's' : ''));
        if (c.docs) parts.push(c.docs + ' document' + (c.docs > 1 ? 's' : ''));
        return parts.join(' · ');
    }
    get missingComments() { return this.picked.filter((p) => !this.okComment(p.comment)).length; }
    get showErrors() { return this.tried && (!this.hasPicked || this.missingComments > 0 || this.hasUnassigned); }
    get errorText() {
        const u = this.unassigned.length;
        if (u) return u + ' copilot finding' + (u > 1 ? 's' : '') + ' marked to return ' + (u > 1 ? 'have' : 'has') + ' no item yet. Choose what the applicant should correct, or undo the decision.';
        if (!this.hasPicked) return 'Choose at least one section, record, field or document to send back.';
        return this.missingComments + ' item' + (this.missingComments > 1 ? 's need' : ' needs') + ' a comment for the applicant (at least 5 characters).';
    }
    get teamOptions() { return TEAMS.map((t) => ({ value: t, label: t, selected: t === this.team })); }
    get dueOptions() { return DUE_DAYS.map((n) => ({ value: String(n), label: n + ' days · ' + fmtDate(addDays(todayIso(), n)), selected: n === this.dueDays })); }
    get returnLabel() { return this.hasPicked ? 'Return ' + this.picked.length + ' item' + (this.picked.length > 1 ? 's' : '') + ' for correction' : 'Return for correction'; }

    handleTeam(e) { this.team = e.target.value; }
    handleDue(e) { this.dueDays = parseInt(e.target.value, 10) || 14; }
    handleSummary(e) { this.summary = e.target.value; }
    gotoPick(e) {
        const step = e.currentTarget.dataset.step, id = e.currentTarget.dataset.id;
        if (this.collapsed[step]) this.collapsed = Object.assign({}, this.collapsed, { [step]: false });
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        requestAnimationFrame(() => {
            const ta = this.template.querySelector('textarea[data-comment="' + id + '"]'); // straight to the item and its comment
            if (ta) { ta.scrollIntoView({ behavior: 'smooth', block: 'center' }); ta.focus({ preventScroll: true }); return; }
            const el = this.template.querySelector('[data-sec="' + step + '"]');
            if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); el.focus({ preventScroll: true }); }
        });
    }

    submit() {
        this.tried = true;
        if (!this.hasPicked || this.missingComments || this.hasUnassigned) {
            const first = this.picked.filter((p) => !this.okComment(p.comment))[0];
            // eslint-disable-next-line @lwc/lwc/no-async-operation
            if (first) requestAnimationFrame(() => { const t = this.template.querySelector('[data-comment="' + first.id + '"]'); if (t) t.focus(); });
            return;
        }
        const items = this.picked.map((p, i) => {
            const it = { id: 'c' + (i + 1), step: p.step, title: p.title, comment: p.comment.trim() }, findings = this.linkedTo(p.id);
            if (findings.length) it.findings = findings; // Salesforce marks them as returned
            const parts = p.id.split(':');
            if (p.kindLabel === 'Section') it.scope = 'step';
            else if (p.kindLabel === 'Document') it.docs = [parts[2]];
            else if (p.kindLabel === 'Field') it.fields = [parts[2]];
            else {
                it.record = p.record;
                if (p.kindLabel === 'Record') it.scope = 'record';
                else if (p.kindLabel === 'Record document') it.docs = [parts[3]];
                else it.fields = [parts[3]];
            }
            return it;
        });
        const correction = {
            stage: this.stage, returnedOn: todayIso(), dueBy: addDays(todayIso(), this.dueDays), officer: this.team,
            summary: (this.summary || '').trim() || DEFAULT_SUMMARY, items
        };
        fire(this, 'officer-return', { correction });
        if (!this.backend) { this.sel = {}; this.tried = false; } // the record page clears once Salesforce saved it
    }
    /** What the officer can do in Salesforce when there is nothing to return or approve */
    backendBlocked(s) {
        if (s === 'Draft') return { title: 'Not submitted yet', text: 'The applicant is still completing Stage 1. There is nothing to review until they pay and submit it.', noBtn: true };
        if (s === 'Submitted') return { title: 'Submitted - review not started', text: 'Start the review to return items or approve the stage.', btnLabel: 'Start review', icon: 'eye', act: 'officer-under-review' };
        if (s === 'Documents required') return { title: 'Stage 1 approved - waiting for Stage 2', text: 'The applicant is generating, signing and uploading their Stage 2 documents. The review continues when they submit Stage 2.', noBtn: true };
        if (s === 'Payment under verification') return { title: 'Bank transfer to verify', text: 'The applicant has sent proof of a bank transfer for the additional fee. Confirm it once the payment is matched; the review then continues.', btnLabel: 'Confirm payment received & resume review', icon: 'check-circle', act: 'officer-payment-received' };
        if (s === 'Returned for payment') return { title: 'Waiting for the additional fee', text: 'An additional fee is due from the applicant. Confirm it here if it was paid outside the portal.', btnLabel: 'Confirm payment received & resume review', icon: 'check-circle', act: 'officer-payment-received' };
        if (s === 'Licence issued') return { title: 'Licence issued', text: 'Both stages are approved. There is nothing left to review.', noBtn: true };
        return { title: 'Nothing to review right now', text: 'The application is "' + s + '". Items can only be returned or approved while it is under review.', noBtn: true };
    }
    get showBlockedBtn() { return !!this.blocked && !this.blocked.noBtn; }
    get showSimBanner() { return !this.backend; }
    get blockedBtnLabel() { return (this.blocked && this.blocked.btnLabel) || 'Put the application under review'; }
    get blockedIcon() { return (this.blocked && this.blocked.icon) || 'eye'; }
    putUnderReview() { fire(this, (this.blocked && this.blocked.act) || 'officer-under-review', {}); }

    /* ---------------- decision: return items, or approve the stage ---------------- */
    get isReturn() { return this.mode === 'return'; }
    get isApprove() { return this.mode === 'approve'; }
    get canApprove() { return this.status === 'Under review'; }
    get returnTabCls() { return 'rc-tab' + (this.isReturn ? ' is-on' : ''); }
    get approveTabCls() { return 'rc-tab' + (this.isApprove ? ' is-on' : ''); }
    get returnPressed() { return String(this.isReturn); }
    get approvePressed() { return String(this.isApprove); }
    showReturn() { this.mode = 'return'; }
    showApprove() { this.mode = 'approve'; }
    get approveTitle() { return this.stage === 2 ? 'Approve Stage 2 & issue the licence' : 'Approve Stage 1 & open Stage 2'; }
    get approveIntro() { return this.stage === 2 ? 'Confirm the documents are complete. The licence is issued and the applicant’s Business Portal opens.' : 'Approve and reserve one proposed name and confirm the verifications. Stage 2 (documents) then opens for the applicant.'; }
    get approveLabel() { return this.stage === 2 ? 'Approve & issue licence' : 'Approve Stage 1'; }
    get checkList() { return (CHECKS[this.stage] || []).map((c) => ({ ...c, id: 'rc-chk-' + c.key, checked: !!this.checks[c.key] })); }
    get needsName() { return this.stage === 1 && NAME_APPROVAL.appliesTo.indexOf(this.appData.entity) > -1; }
    get nameOptions() {
        const d = this.appData || {};
        return [['name1', 'Name 1', d.name1En, d.name1Ar], ['name2', 'Name 2', d.name2En, d.name2Ar]].filter((n) => n[2])
            .map((n) => ({ key: n[0], label: n[1], en: n[2], ar: n[3] || '', id: 'rc-name-' + n[0], checked: this.nameKey === n[0] }));
    }
    get approveBlockers() {
        const out = [];
        if (this.hasPicked) out.push('You have ' + this.picked.length + ' item(s) selected to return - clear them, or return them instead.');
        if (this.hasUnassigned) out.push(this.unassigned.length + ' copilot finding(s) are marked to return - undo them, or return them instead.');
        if (this.needsName && !this.nameKey) out.push('Choose the name to approve and reserve.');
        const miss = (CHECKS[this.stage] || []).filter((c) => !this.checks[c.key]).length;
        if (miss) out.push('Confirm ' + miss + ' more verification' + (miss > 1 ? 's' : '') + '.');
        return out;
    }
    get approveErrors() { return this.approveTried && this.approveBlockers.length > 0; }
    get approveErrorList() { return this.approveBlockers.map((t, i) => ({ key: 'e' + i, text: t })); }
    handleCheckItem(e) { this.checks = Object.assign({}, this.checks, { [e.target.dataset.key]: e.target.checked }); }
    handleName(e) { this.nameKey = e.target.value; }
    approve() {
        this.approveTried = true;
        if (this.approveBlockers.length) return;
        const n = this.nameOptions.filter((x) => x.key === this.nameKey)[0];
        fire(this, this.stage === 2 ? 'officer-approve-2' : 'officer-approve-1', { team: this.team, checks: Object.keys(this.checks).filter((k) => this.checks[k]),
            name: n ? { key: n.key, label: n.label, en: n.en, ar: n.ar } : null });
        if (!this.backend) { this.checks = {}; this.nameKey = ''; this.approveTried = false; }
    }
    viewAsApplicant() { fire(this, 'act-as', { value: 'applicant' }); }
}

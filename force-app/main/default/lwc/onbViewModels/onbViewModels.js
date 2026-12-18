/* =====================================================================
   View-models: turn the Journey (c/onbEngine) into plain objects for
   the child components. This is the presentation half of the
   prototype's renderStepper / stepHead / renderActions / renderDrivers /
   renderReview - same labels, classes and rules, no HTML strings.
   ===================================================================== */
import { STEP_STATUS_LABEL, SECTION_LABEL, GUIDELINES, RETURNED_STATUSES, STAGE2_OPEN } from 'c/onbContentConfig';
import { STEP_GUIDE, PRICING, STAGE_INFO } from 'c/onbServiceConfig';
import { normalise, visibleQuestions, fixedOf, optLabel, resolve, isStage2, reason, driversComplete, invoiceTotal } from 'c/onbRules';
import { fmtDate, money, pad2 } from 'c/onbUtils';

/* ------------------------------------------------------------------ */
/* Stepper (vertical) + compact mobile progress                        */
/* ------------------------------------------------------------------ */
export function stepperVm(j) {
    const S = j.S, steps = j.steps(), total = steps.length, t = j.tally(), sec = j.sectionTally();
    const shownTotal = pad2(j.numTotal()), curLabel = j.numLabel(S.current);
    const items = steps.map((st, i) => {
        const status = j.stepStatus(i), locked = !j.canGo(i), current = i === S.current, lk = locked ? j.lockInfo(i) : null;
        const note = locked ? null : j.stepNote(i); // name approval / document generation wording
        const attention = !S.readOnly && !locked && ((S.showErrors[i] && status !== 'complete') || !!(note && note.attention));
        const open = status === 'complete' ? 0 : j.openCount(i);
        let label = locked ? (lk ? lk.label : 'Locked') : STEP_STATUS_LABEL[status] + (status === 'partial' ? ' · ' + open + ' open' : '');
        if (attention) label = 'Required to submit · ' + open + ' open';
        if (note && !(S.showErrors[i] && status !== 'complete' && !note.attention)) label = note.label;
        if (S.readOnly) label = current ? 'Viewing' : 'Submitted';
        if (S.corr && st.type !== 'resubmit') label = status === 'complete' ? 'Corrected' : (attention ? 'Required to resubmit · ' : 'To correct · ') + open + ' open';
        if (S.corr && st.type === 'resubmit') label = status === 'complete' ? 'Ready' : 'Last step';
        if (st.ctx) label = current ? 'Viewing · no changes requested' : 'No changes requested';
        const sub = !!st.grp;
        return {
            key: st.key, index: i, title: st.title, desc: st.desc, assumed: !!st.assumed, state: label,
            // internal, for the section header
            _status: status, _attention: attention, _locked: locked, _open: open, _ctx: !!st.ctx, _grp: st.grp,
            cls: 'stepper__item ' + (st.ctx ? 'is-context' : 'is-' + status) + (sub ? ' is-sub' + (st.grp.last ? ' is-sub-last' : '') : '') + (current ? ' is-current' : '') + (attention ? ' is-attention' : '') + (locked ? ' is-locked' : ''),
            markerIcon: locked ? 'lock' : st.ctx ? '' : note && note.icon ? note.icon : status === 'complete' ? 'check' : '', marker: attention && !current ? '!' : st.marker || pad2(i + 1),
            disabled: locked, lockTitle: locked ? (lk ? lk.title : null) : null, current: current ? 'step' : null,
            aria: (sub ? fill(SECTION_LABEL.subAria, { num: st.numLabel, section: pad2(st.num), title: st.grp.title }) : 'Step ' + j.numLabel(i) + ' of ' + shownTotal) + ': ' + st.title + ', ' + label
        };
    });
    // corrections: optionally show only the flagged screens (the current one always stays visible)
    const visible = S.corr && S.corrView === 'flagged' ? items.filter((it, i) => !steps[i].ctx || i === S.current) : items;
    // a section header before the first visible sub-section of each group; its status sums up its sub-sections
    const shownItems = [], headed = {};
    // stage markers: where both stages show (read-only full view), a heading before each stage's first step
    const both = steps.some((x) => isStage2(x)) && steps.some((x) => !isStage2(x) && x.type !== 'resubmit');
    let lastStage = 0;
    visible.forEach((it) => {
        const stp = steps[it.index], n = isStage2(stp) ? 2 : 1;
        if (both && n !== lastStage && stp.type !== 'resubmit') { shownItems.push(stageItem(n, n === 1 ? 'Approved' : '')); lastStage = n; }
        const g = it._grp;
        if (g && !headed[g.key]) { headed[g.key] = true; shownItems.push(groupItem(j, g, items)); }
        shownItems.push(it);
    });
    // Stage 1 draft: what comes after approval; Stage 2: Stage 1 shown as done, one click to view it
    if (!S.readOnly && !S.corr && !S.s2) shownItems.push(stageItem(2, 'Opens after Stage 1 is approved', true));
    if (S.s2) shownItems.unshift(stageItem(1, 'Approved' + (S.req.stage1 ? ' ' + fmtDate(S.req.stage1.approvedOn) : ''), false, true));
    shownItems.forEach((it) => { delete it._status; delete it._attention; delete it._locked; delete it._open; delete it._ctx; delete it._grp; });
    const status = S.req ? S.req.status : 'Draft';
    let head;
    if (S.corr) {
        const cd = j.corrDoneCount(), ct = j.corrItems().length, flaggedOnly = S.corrView === 'flagged';
        const summary = j.corrSummaryVm(), flaggedSteps = steps.filter((s2) => !s2.ctx && s2.type !== 'resubmit').length;
        head = {
            corrSummary: {
                done: cd, pending: ct - cd, allDone: cd === ct,
                doneText: cd + ' done', pendingText: (ct - cd) + ' pending',
                title: cd === ct ? 'All corrections entered - ready to resubmit' : (ct - cd) + ' of ' + ct + ' still to correct',
                items: summary.filter((x) => !x.done).concat(summary.filter((x) => x.done)), // pending first
                open: S.corrSummaryOpen !== false
            },
            corrFilter: {
                allLabel: 'All steps', allCount: String(total), allPressed: String(!flaggedOnly),
                flaggedLabel: 'To correct', flaggedCount: String(flaggedSteps), flaggedPressed: String(flaggedOnly),
                hint: flaggedOnly ? 'Showing only the screens the Authority flagged.' : 'Greyed-out screens have no changes requested - open them to view.'
            }, eyebrow: 'Corrections requested', refLabel: 'Application', progressText: cd + ' of ' + ct + ' items corrected', pctText: Math.round((cd / ct) * 100) + '%',
            valuenow: cd, valuemax: ct, barStyle: 'width:' + (cd / ct) * 100 + '%', progressLabel: 'Items corrected', showTally: false,
            footIcon: 'lock', footText: 'Only the screens the Authority flagged can be changed. Greyed-out screens are shown as you submitted them.', showFullLink: false };
    } else if (S.s2) {
        head = { eyebrow: STAGE_INFO[2].label, refLabel: 'Request No', progressText: sec.done + ' of ' + sec.total + ' steps complete', pctText: Math.round((sec.done / sec.total) * 100) + '%',
            valuenow: sec.done, valuemax: sec.total, barStyle: 'width:' + (sec.done / sec.total) * 100 + '%', progressLabel: 'Steps complete', showTally: true,
            footIcon: 'lock', footText: 'Stage 1 is approved and read-only. Upload every document, then submit Stage 2.', showFullLink: true };
    } else {
        head = { eyebrow: S.readOnly ? 'Service request' : STAGE_INFO[1].label, refLabel: 'Request No', progressText: sec.done + ' of ' + sec.total + ' steps complete', pctText: Math.round((sec.done / sec.total) * 100) + '%',
            valuenow: sec.done, valuemax: sec.total, barStyle: 'width:' + (sec.done / sec.total) * 100 + '%', progressLabel: 'Steps complete', showTally: !S.readOnly,
            footIcon: S.readOnly || !S.unlocked ? 'lock' : 'layers',
            footText: S.readOnly ? 'Submitted applications are read-only.' : S.unlocked ? 'Complete steps in any order. Save any time - you pay and submit Stage 1 when every step is completed.' : 'Complete step 1 to unlock all other steps.' };
    }
    const r = 18, c = 2 * Math.PI * r, cs = j.stepStatus(S.current);
    return Object.assign(head, {
        service: S.def.title, ref: j.srNo(), status, stage: j.stage(), items: shownItems, tally: t, current: S.current,
        compact: {
            dash: String(c), offset: String(c * (1 - sec.done / sec.total)), label: curLabel.replace(/^0/, '') + '/' + j.numTotal(),
            sub: 'Step ' + curLabel + ' of ' + shownTotal + ' · ' + (S.readOnly ? 'Submitted' : S.corr ? (cs === 'complete' ? 'Corrected' : 'To correct') : STEP_STATUS_LABEL[cs]),
            title: j.step().title,
            sub2: S.readOnly ? '' : S.corr ? j.corrDoneCount() + ' of ' + j.corrItems().length + ' items corrected' : t.complete + ' completed · ' + t.partial + ' in progress · ' + t.empty + ' not started'
        }
    });
}

/* Stage marker in the stepper (not a step): teaser = Stage 2 still to come; link = open the read-only Stage 1 */
function stageItem(n, state, teaser, link) {
    const info = STAGE_INFO[n];
    return { key: 'stage-' + n + (teaser ? '-t' : ''), isStage: true, title: info.label, state, link: !!link,
        cls: 'stepper__stage' + (teaser ? ' is-teaser' : '') + (state && /^Approved/.test(state) ? ' is-done' : ''), icon: teaser ? 'lock' : /^Approved/.test(state || '') ? 'check-circle' : 'layers' };
}

/* '{n} parts' → '2 parts' */
function fill(t, v) { return String(t || '').replace(/\{(\w+)\}/g, (m, k) => (v[k] != null ? v[k] : '')); }

/* Section header for a group of sub-sections (e.g. 05 Ownership & Control → 5.1, 5.2).
   Its status is derived from the sub-sections; clicking it opens the first one that needs work. */
function groupItem(j, g, items) {
    const S = j.S, kids = items.filter((it) => it._grp && it._grp.key === g.key), n = kids.length;
    const st0 = j.step(kids[0].index), num = pad2(st0.num);
    const hasCurrent = kids.some((k) => k.index === S.current);
    const locked = kids.every((k) => k._locked), attention = kids.some((k) => k._attention);
    const work = S.corr ? kids.filter((k) => !k._ctx) : kids; // corrections: only the flagged sub-sections count
    const doneN = work.filter((k) => k._status === 'complete').length, openN = work.reduce((a, k) => a + k._open, 0);
    const L = (k) => fill(SECTION_LABEL[k], { n, done: doneN, open: openN });
    let status, label;
    if (locked) { status = 'empty'; label = L('locked'); }
    else if (S.readOnly) { status = 'complete'; label = L(hasCurrent ? 'viewing' : 'submitted'); }
    else if (S.corr && !work.length) { status = 'context'; label = L('corrContext'); }
    else if (S.corr) {
        status = doneN === work.length ? 'complete' : 'partial';
        label = L(status === 'complete' ? 'corrDone' : attention ? 'corrAttention' : 'corrPending');
    } else {
        status = doneN === n ? 'complete' : kids.every((k) => k._status === 'empty') ? 'empty' : 'partial';
        label = L(attention && status !== 'complete' ? 'attention' : status);
    }
    // where the header takes you: the first sub-section still needing work, else the first one
    const target = (work.filter((k) => k._status !== 'complete')[0] || work[0] || kids[0]).index;
    return {
        key: 'grp-' + g.key, index: target, title: g.title, desc: g.desc, assumed: false, state: label, isGroup: true,
        cls: 'stepper__item stepper__group ' + (status === 'context' ? 'is-context' : 'is-' + status) + (hasCurrent ? ' has-current' : '') + (attention && status !== 'complete' ? ' is-attention' : '') + (locked ? ' is-locked' : ''),
        markerIcon: locked ? 'lock' : status === 'complete' ? 'check' : '', marker: attention && status !== 'complete' ? '!' : num,
        disabled: locked, lockTitle: locked ? 'Complete step 1 first to unlock this step' : null, current: null,
        aria: 'Step ' + num + ' of ' + pad2(j.numTotal()) + ': ' + g.title + ', ' + n + ' sub-sections, ' + label + '. Opens ' + j.step(target).title
    };
}

/* ------------------------------------------------------------------ */
/* Step heading, banners, guidelines and error summary                 */
/* ------------------------------------------------------------------ */
function stepGuide(st) {
    const key = STEP_GUIDE[st.key] || (st.type === 'documents' ? 'documents' : st.type === 'payment' ? 'processing' : null);
    return key ? GUIDELINES.filter((g) => g.key === key)[0] || null : null;
}
export function stepHeaderVm(j) {
    const S = j.S, st = j.step(), status = j.stepStatus(S.current);
    let badge = null;
    if (st.ctx) badge = { cls: 'badge badge--neutral', text: 'No changes requested' };
    else if (!S.readOnly) {
        if (S.corr) badge = status === 'complete' ? { cls: 'badge badge--success', text: st.type === 'resubmit' ? 'Ready' : 'Corrected' } : { cls: 'badge badge--warning', text: st.type === 'resubmit' ? 'Last step' : 'To correct' };
        else badge = { complete: { cls: 'badge badge--success', text: 'Completed' }, partial: { cls: 'badge badge--warning', text: 'In progress' }, empty: { cls: 'badge badge--neutral', text: 'Not started' } }[status];
    }
    let intro;
    if (st.ctx) intro = st.desc;
    else if (S.corr && st.recordCorr) intro = 'The Authority returned ' + (st.corrItems.length === 1 ? 'one item' : st.corrItems.length + ' items') + ' for specific records on this screen. Only those details and documents are open below - every other record stays as you submitted it.';
    else if (S.corr && st.docGenCorr) intro = 'Only the returned documents need a new signed and notarised copy. Every other generated document is accepted.';
    else if (S.corr) intro = st.corrItems ? 'The Authority flagged ' + (st.corrItems.length === 1 ? 'one item' : st.corrItems.length + ' items') + ' on this screen. Make the change below - nothing else here needs your attention.' : 'Check what you changed, then resubmit. Only these items go back for review.';
    else intro = st.intro && !S.readOnly ? st.intro : st.desc;

    const g = stepGuide(st);
    const guide = g && !S.readOnly && !st.ctx ? { key: g.key, stepKey: st.key, icon: g.icon, sub: g.title + ' · ' + g.items.length + ' points', open: !S.guideClosed[st.key],
        items: g.items.map((x, i) => ({ key: g.key + i, text: x })), allLabel: 'All guidelines for ' + S.def.title } : null;

    const banners = [], req = S.req, pay = req.payment;
    const payDue = !!(pay && req.status === 'Returned for payment');
    if (S.readOnly && RETURNED_STATUSES.indexOf(req.status) > -1) banners.push({ key: 'b1', cls: 'alert alert--warning readonly-banner', icon: 'flag', title: 'This is a read-only copy of what you submitted', text: 'To make the requested changes, ', linkLabel: 'go to your corrections', linkAct: 'corrections', after: '.' });
    else if (S.readOnly && req.status === STAGE2_OPEN) banners.push({ key: 'b8', cls: 'alert alert--success readonly-banner', icon: 'check-circle', title: 'Stage 1 is approved - this is a read-only copy', text: 'Your documents are due in Stage 2. ', linkLabel: 'Go to Stage 2 documents', linkAct: 'corrections', after: '.' });
    else if (S.readOnly && payDue) banners.push({ key: 'b2', cls: 'alert alert--warning readonly-banner', icon: 'receipt', title: 'Additional payment of ' + money(invoiceTotal(pay).total) + ' is due by ' + fmtDate(pay.dueBy), text: 'This is a read-only copy of what you submitted. ', linkLabel: 'Review and pay', linkAct: 'pay', after: ' to continue your application.' });
    else if (S.readOnly && req.status === 'Payment under verification') banners.push({ key: 'b3', cls: 'alert alert--info readonly-banner', icon: 'bank', title: 'We’re verifying your bank transfer', text: 'This is a read-only copy of what you submitted. ', linkLabel: 'View payment', linkAct: 'paystatus' });
    else if (S.readOnly) banners.push({ key: 'b4', cls: 'alert alert--info readonly-banner', icon: 'lock', title: 'This request is ' + req.status.toLowerCase(), text: 'You are viewing a read-only copy of the submitted application.' });
    if (st.ctx) banners.push({ key: 'b6', cls: 'alert alert--info readonly-banner', icon: 'lock', title: 'No changes requested on this screen', text: 'It is shown as you submitted it, for reference. Only the screens the Authority flagged can be changed.' });
    if (S.s2 && S.current === 0) {
        const a = j.nameApproval();
        banners.push({ key: 'b9', cls: 'alert alert--success readonly-banner', icon: 'check-circle', title: 'Stage 1 approved' + (a && a.approved ? ' · “' + a.approved.en + '” is reserved until ' + fmtDate(a.reservedUntil) : ''),
            text: 'Your documents are generated with the approved name and the Stage 1 details, which can no longer change. ', linkLabel: 'View Stage 1 application', linkAct: 'view-full', after: '' });
    }
    if (!S.readOnly && !S.unlocked && S.current === 0) banners.push({ key: 'b5', cls: 'alert alert--info readonly-banner', icon: 'info', title: 'Start here', text: 'Complete this step to create your request. All other steps then unlock and can be completed in any order.' });

    let errors = null;
    if (S.showErrors[S.current] && !S.readOnly) {
        const v = j.validateStep(S.current);
        if (v.messages.length) errors = {
            title: (v.messages.length === 1 ? 'This step has 1 open item' : 'This step has ' + v.messages.length + ' open items') + (S.corr ? ' - required before you can resubmit' : S.s2 ? ' - required before you can submit Stage 2' : S.unlocked ? ' - required before you can submit Stage 1' : ' - complete it to create your request'),
            messages: v.messages.map((m, i) => ({ key: 'm' + i, text: m.text, target: m.target || null, hasGoto: m.goto != null, goto: m.goto }))
        };
    }
    return {
        eyebrow: 'Step ' + j.numLabel(S.current) + ' of ' + pad2(j.numTotal()) + (st.grp ? ' · ' + st.grp.title : ''), assumed: !!st.assumed, badge, title: st.title, intro,
        hasCorr: !!st.corrItems, corrItems: st.corrItems ? j.corrPanelVm(st) : [],
        reviewFlag: !S.readOnly && S.data.reviewFlags && S.data.reviewFlags[st.key] ? S.data.reviewFlags[st.key] : '',
        guide, banners, errors
    };
}

/* ------------------------------------------------------------------ */
/* Action bar                                                          */
/* ------------------------------------------------------------------ */
export function actionsVm(j) {
    const S = j.S, i = S.current, last = j.steps().length - 1, t = j.tally();
    if (j.step().ctx) {
        return { showBack: j.adjacent(-1) > -1, showSave: false, statusIcon: 'lock', statusText: 'Read-only · no changes requested', primaryLabel: 'Next', primaryAct: 'next', primaryAfter: true,
            extraText: j.corrDoneCount() + '/' + j.corrItems().length + ' items corrected', loading: false };
    }
    const vm = { showBack: S.corr ? j.adjacent(-1) > -1 : i > 0, showSave: !S.readOnly, saveLabel: S.corr ? 'Save progress' : 'Save as draft', loading: !!S.submitting || !!S.nextBusy };
    if (S.readOnly) Object.assign(vm, { statusIcon: 'lock', statusText: 'Read-only' });
    else if (S.dirty) Object.assign(vm, { statusIcon: 'edit', statusText: 'Unsaved changes' });
    else if (S.lastSaved) Object.assign(vm, { statusIcon: 'check', statusText: 'Draft saved ' + S.lastSaved });
    else Object.assign(vm, { statusIcon: 'info', statusText: 'Not saved yet' });
    if (S.readOnly) Object.assign(vm, i < last ? { primaryLabel: 'Next', primaryAct: 'next', primaryAfter: true } : { primaryLabel: 'Done', primaryAct: 'done' });
    else if (S.returnToReview && i < j.reviewIndex()) Object.assign(vm, { primaryLabel: 'Save & return to review', primaryAct: 'next' });
    else if (!S.unlocked) Object.assign(vm, { primaryLabel: 'Create request & continue', primaryAct: 'next', primaryAfter: true });
    else if (i === last) Object.assign(vm, { primaryLabel: S.corr ? 'Resubmit to the Authority' : S.s2 ? 'Submit Stage 2 documents' : S.data.paymentMethod === 'Online Payment' ? 'Pay & submit Stage 1' : 'Submit Stage 1', primaryAct: 'submit',
        primaryIcon: t.open.length ? 'lock' : 'send', primaryTitle: t.open.length ? t.open.length + ' step(s) still open' : null });
    else Object.assign(vm, { primaryLabel: 'Save & next', primaryAct: 'next', primaryAfter: true });
    // name approval / Document Notarization holding the application up - said once, with the way to the request
    const hold = j.holdVm();
    if (hold) {
        vm.hold = hold;
        if (i === last && j.notarizationActive()) Object.assign(vm, { primaryLabel: 'Submission on hold', primaryIcon: 'lock', primaryDisabled: true, primaryTitle: hold.text });
    }
    if (S.corr) vm.extraText = j.corrDoneCount() + '/' + j.corrItems().length + ' items corrected';
    else if (!S.readOnly && S.unlocked) { const sec = j.sectionTally(); vm.checklistText = sec.done + '/' + sec.total + ' steps completed' + (sec.open ? ' - ' + sec.open + ' open' : ' - ready to submit'); }
    return vm;
}

/* ------------------------------------------------------------------ */
/* Step 1: driving factors + live path                                 */
/* ------------------------------------------------------------------ */
export function driversVm(j) {
    const S = j.S, d = S.data, nd = normalise(d), showErr = S.showErrors[S.current], locked = j.isLocked(S.current);
    // one question at a time: show answered questions plus the next unanswered one (all of them when read-only)
    const all = visibleQuestions(nd);
    let upto = all.findIndex((q) => !nd[q.key] && !fixedOf(q, nd));
    upto = locked || upto < 0 ? all.length : upto + 1;
    const questions = all.slice(0, upto).map((q, i) => {
        const fixed = fixedOf(q, nd), val = nd[q.key], missing = !!(showErr && !val);
        const isNext = !val && !fixed && i === upto - 1 && i > 0;
        const lockNote = '';
        return {
            lockNote, disabled: locked || !!lockNote,
            key: q.key, focusKey: 'drv-' + q.key, cls: 'drv-q' + (missing ? ' has-error' : '') + (isNext ? ' is-next' : ''), title: q.title, help: q.help, answered: !!val, n: i + 1, missing,
            fixed: fixed ? { label: optLabel(q.key, fixed.v), why: fixed.why } : null,
            optsCls: 'drv-opts' + (q.options.length > 3 ? ' is-4' : ''),
            options: q.options.map((o) => ({ v: o.v, label: o.label, desc: o.desc, icon: o.icon, adds: o.adds ? o.adds.join(' · ') : '', checked: String(val === o.v), cls: 'drv-opt' + (val === o.v ? ' is-on' : '') }))
        };
    });
    // Stage 1 path (what the applicant fills in now) + the Stage 2 documents requested after the initial review
    const r = resolve(S.baseDef, d), dv = r.drivers, docs = [];
    resolve(S.baseDef, d, { stage2: true }).steps.filter(isStage2).forEach((st) => (st.uploads || []).forEach((u) => { if (u.required) docs.push(u); }));
    const notes = [];
    if (dv.entity === 'branch-foreign') notes.push('Parent company documents issued abroad must be attested by the UAE embassy and the Ministry of Foreign Affairs - allow 2–4 weeks so they are ready for Stage 2.');
    if (dv.regulated === 'yes') notes.push('Regulator approval can take up to 30 days - start it early so it is ready for Stage 2.');
    const fees = j.fees();
    if (dv.entity) notes.push('Payable when you submit Stage 1: ' + fees.totalLabel + ' (NER fee' + (fees.net > PRICING.nerFee ? ' + additional activities' : '') + '). Licence fee waived for the first year.');
    return {
        readOnly: locked, questions,
        moreToCome: upto < all.length, moreText: 'More questions will appear as you answer - only the ones that apply to you.',
        path: {
            count: 'Stage 1 · ' + r.steps.length + ' steps · documents in Stage 2', incomplete: !driversComplete(normalise(d)),
            steps: r.steps.map((st) => ({ key: st.key, n: st.sub ? st.marker : st.num, title: (st.grp && st.grp.first ? st.grp.title + ' · ' : '') + st.title, cls: (st.when ? 'is-cond' : '') + (st.sub ? ' is-sub' : ''), why: st.when ? reason(st.when, dv) : '' })),
            docsLabel: 'Stage 2 · after Stage 1 is approved - generated documents + ' + docs.length + ' supporting', docs: docs.map((u) => ({ key: u.key, label: u.label, why: u.when ? reason(u.when, dv) : '' })),
            notes: notes.map((n, i) => ({ key: 'n' + i, text: n })), hasNotes: notes.length > 0
        }
    };
}

/* ------------------------------------------------------------------ */
/* Review: one block per previous step                                 */
/* ------------------------------------------------------------------ */
export function reviewBlocks(j) {
    const out = [];
    for (let i = 0; i < j.S.current; i++) {
        const ok = j.isValid(i), st = j.step(i);
        out.push({ key: st.key, index: i, title: st.title, ok, step: st, numStyle: ok ? '' : 'background:var(--warning-tint);color:var(--warning)', warning: ok ? '' : j.validateStep(i).messages[0].text });
    }
    return out;
}

/* Fee note for the step-1 path panel */
export function pricingNote() { return PRICING.note; }
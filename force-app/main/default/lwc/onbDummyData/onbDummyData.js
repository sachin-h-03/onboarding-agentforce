/* =====================================================================
   DUMMY APPLICATION DATA - one applicant, one application (Company
   Registration). The status of that application drives every screen.
   Source: prototype js/onb-data.js. No Salesforce records are used.

   SCENARIOS are predefined application states (the "Scenario" switcher),
   grouped by stage:
     Stage 1 - draft, ready to submit, under review, returned for
               correction (section / record / field / document items),
               corrections resubmitted
     Stage 2 - documents open (Stage 1 approved, name reserved), under
               final review, documents returned, extra payment, licence.
   There is no separate name request: the Authority approves and reserves
   the name when it approves Stage 1.
   ===================================================================== */
export const MOCK_TODAY = '2026-12-10';
/* "Today" for dates the portal writes: the fixed MOCK_TODAY for the sample scenarios (their dates are relative to it),
   the real date for a signed-in applicant's own requests (useRealToday). */
let realToday = false;
export function useRealToday(on) { realToday = !!on; }
export function todayIso() {
    if (!realToday) return MOCK_TODAY;
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
export const APP_ID = '00032118';
/* Service request numbers shown to the applicant: SR-{number}. Sub-requests (name approval,
   Document Notarization) take the next numbers in the same sequence. */
export const SR_PREFIX = 'SR-';
export const APP_SR = SR_PREFIX + APP_ID;

export const USER = { firstName: 'Alex', fullName: 'Alex Morgan', initials: 'AM', email: 'applicant@example.com', role: 'Applicant' };
export const COMPANY = { name: 'Silverline Technologies FZ LLC', licenceNo: 'BL-2219' };

export const NOTIFICATIONS = [
    { id: 'n1', kind: 'warning', icon: 'flag', title: 'Your application was returned for correction', time: '2026-11-27', unread: true },
    { id: 'n2', kind: 'info', icon: 'inbox', title: 'Application ' + APP_SR + ' received', time: '2026-11-18' }
];

const OFFICERS = [
    { id: 'o1', name: 'Omar Hassan', roles: ['General Manager', 'Director', 'Secretary', 'Shareholder', 'Legal Representative'], dial: '+971', mobile: '501234567', email: 'omar.hassan@example.com', passport: 'TESTP000002', nationality: 'United Arab Emirates' },
    { id: 'o2', name: 'Daniel Smith', roles: ['Director', 'Shareholder', 'Legal Representative'], dial: '+91', mobile: '963852147', email: 'daniel.smith@example.com', passport: 'TESTP000003', nationality: 'India' }
];

/* ---------------- Proposed names ----------------
   Both names passed the Registry availability check (pseudo API results stored as they would be). */
const N1 = { en: 'Silverline Technologies FZ LLC', ar: 'سلفرلاين تكنولوجيز م.ح ذ.م.م' };
const N2 = { en: 'Silverline Media FZ LLC', ar: 'سلفرلاين ميديا م.ح ذ.م.م' };
const ncOk = (n) => ({ available: true, code: 'OK', reason: 'Available to reserve.', suggestions: [], en: n.en, ar: n.ar, checkedAt: '2026-11-25T09:00:00.000Z' });
/* ---------------- Every step up to Ownership & Control, as entered (drafts and the submitted application) ---------------- */
const DETAILS = {
    entity: 'fzllc', holders: 'individuals', facility: 'office', regulated: 'no', // driving factors
    legalEntity: 'FZ-LLC', website: 'www.silverline.example',
    name1En: N1.en, name1Ar: N1.ar, name2En: N2.en, name2Ar: N2.ar,
    nameCheck: { name1En: ncOk(N1), name2En: ncOk(N2) }, arManual: {},
    contactEmail: 'applicant@example.com', contactDial: '+971', contactMobile: '501112233', zone: 'Yas Creative Hub', building: 'Building B', correspondenceLang: 'English', smsUpdates: false,
    officeType: 'Private office',
    activities: ['Advertising', 'Animation', 'Branding', 'Content Management Services', 'Digital Content Production'], mainActivity: 'Advertising',
    officers: OFFICERS,
    ownership: {
        classes: [{ id: 'K1', type: 'Ordinary', nominal: 10, authorized: 1000, issued: 100, currency: 'AED - UAE dirham' }],
        rows: [
            { id: 'C1', parentId: null, kind: 'company', name: 'Silverline Technologies FZ LLC', share: 100, role: 'Free zone company', holdings: [], d: {} },
            { id: 'S1', parentId: 'C1', kind: 'individual', role: 'General Manager', holdings: [{ classId: 'K1', shares: 60 }], d: { firstName: 'Omar', lastName: 'Hassan', nationality: 'United Arab Emirates', dob: '1985-02-11', passport: 'TESTP000002', passportExpiry: '2031-05-20', email: 'omar.hassan@example.com', residency: 'Resident', emiratesId: '784-1985-1234567-1', pep: 'No', passportDoc: 'Omar_Hassan_Passport.pdf' } },
            { id: 'S2', parentId: 'C1', kind: 'individual', role: 'Director', holdings: [{ classId: 'K1', shares: 40 }], d: { firstName: 'Daniel', lastName: 'Smith', nationality: 'India', dob: '1988-07-03', passport: 'TESTP000003', passportExpiry: '2027-01-15', email: 'daniel.smith@example.com', residency: 'Resident', emiratesId: '784-1988-7654321-1', pep: 'No', passportDoc: 'Daniel_Smith_Passport.pdf' } }
        ]
    },
    uboOther: [], uboConfirmed: true
};
/* Passport copies uploaded with each individual shareholder (record documents the Authority can return one by one) */
const PASSPORTS = {
    'rec-S1-passport': [{ id: 'pp-s1', name: 'Omar_Hassan_Passport.pdf', size: 412000, type: 'application/pdf', date: '2026-11-10', progress: 100 }],
    'rec-S2-passport': [{ id: 'pp-s2', name: 'Daniel_Smith_Passport.pdf', size: 398000, type: 'application/pdf', date: '2026-11-10', progress: 100 }]
};
/* ---------------- Stage 1 ---------------- */
/* A complete Stage 1 draft: every step done, ready for review, payment and submission */
export const READY_DRAFT = Object.assign({}, DETAILS, { termsAccepted: false, declaration: false, paymentMethod: '', uploads: Object.assign({}, PASSPORTS) });
/* Stage 1 as submitted (and paid) */
export const STAGE1 = Object.assign({}, DETAILS, { termsAccepted: true, declaration: true, paymentMethod: 'Online Payment', uploads: Object.assign({}, PASSPORTS) });

/* A new draft: step 1 not answered yet (nothing pre-selected), some details entered */
export const DRAFT = {
    website: 'www.silverline.example',
    name1En: 'Silverline Technologies FZ LLC', name2En: 'Silverline Media FZ LLC',
    activities: ['Advertising', 'Animation'], mainActivity: 'Advertising',
    officers: OFFICERS, uploads: {}
};

/* ---------------- What the Authority returned in Stage 1 ----------------
   One item per pick, at the level the officer chose:
     field      - { step, fields: [name] }                       (a form field; EN / AR names open together)
     record     - { step, record: { id, name, kindLabel }, scope: 'record' }   (everything about one person)
     rec. field - { step, record, fields: [name] }               (one detail of one person)
     rec. doc   - { step, record, docs: ['rec-<id>-passport'] }   (one document of one person)
     section    - { step, scope: 'step' }                         (the whole screen) */
const REC_DANIEL_OFF = { id: 'o2', name: 'Daniel Smith', kindLabel: 'Officer · Director, Shareholder, Legal Representative' };
const REC_DANIEL_SH = { id: 'S2', name: 'Daniel Smith', kindLabel: 'Individual shareholder' };
export const CORRECTION = {
    stage: 1, returnedOn: '2026-11-27', dueBy: '2026-12-11', officer: 'Registration team',
    summary: 'Thanks for your application. Before we can approve Stage 1 a few items need correcting. Only these items are open - everything else stays as you submitted it.',
    items: [
        { id: 'c1', step: 'initial', fields: ['name2En'], title: 'Name 2 (English)',
            comment: '“Silverline Media FZ LLC” is too close to a name reserved by another applicant. Propose a different second name and check its availability.' },
        { id: 'c2', step: 'officers', record: REC_DANIEL_OFF, fields: ['passport'], title: 'Daniel Smith - Passport number',
            comment: 'The passport number entered for Daniel Smith (TESTP000003) does not match the passport record (TESTP000031). Correct the passport number.' },
        { id: 'c3', step: 'shares', record: REC_DANIEL_SH, fields: ['passportExpiry'], title: 'Daniel Smith - Passport expiry date',
            comment: 'The passport expires within 3 months of the application. Enter the expiry date of the renewed passport.' },
        { id: 'c4', step: 'shares', record: REC_DANIEL_SH, docs: ['rec-S2-passport'], title: 'Daniel Smith - Passport copy',
            comment: 'The passport copy is cropped - the machine-readable lines at the bottom are missing. Upload a full colour copy of the renewed passport.' }
    ]
};
const logItem = (it, extra) => Object.assign({ id: it.id, step: it.step, title: it.title, comment: it.comment, scope: it.scope || '', fields: it.fields || [], docs: it.docs || [], record: it.record || null }, extra || {});
const CORR_ROUND_OPEN = { no: 1, type: 'correction', stage: 1, label: 'Correction 1', status: 'open', returnedOn: CORRECTION.returnedOn, dueBy: CORRECTION.dueBy,
    officer: CORRECTION.officer, summary: CORRECTION.summary, items: CORRECTION.items.map((it) => logItem(it)) };
const NEW_N2 = { en: 'Silverline Creative Studios FZ LLC', ar: 'سلفرلاين كريتيف ستوديوز م.ح ذ.م.م' };
const CORR_ROUND_DONE = Object.assign({}, CORR_ROUND_OPEN, { status: 'resubmitted', resubmittedOn: '2026-11-29', items: [
    logItem(CORRECTION.items[0], { stepTitle: 'Company Information', outcome: 'changed', note: '', changes: [
        { kind: 'diff', field: 'name2En', who: '', label: 'Name 2 (English)', from: N2.en, to: NEW_N2.en },
        { kind: 'diff', field: 'name2Ar', who: '', label: 'Name 2 (Arabic)', from: N2.ar, to: NEW_N2.ar }] }),
    logItem(CORRECTION.items[1], { stepTitle: 'Company Officers', outcome: 'changed', note: 'The passport was renewed in October.',
        changes: [{ kind: 'diff', field: 'passport', who: 'Daniel Smith', label: 'Passport number', from: 'TESTP000003', to: 'TESTP000031' }] }),
    logItem(CORRECTION.items[2], { stepTitle: 'Share Capital & Ownership', outcome: 'changed', note: '',
        changes: [{ kind: 'diff', field: 'passportExpiry', who: 'Daniel Smith', label: 'Passport expiry date', from: '15 Jan 2027', to: '12 Oct 2036' }] }),
    logItem(CORRECTION.items[3], { stepTitle: 'Share Capital & Ownership', outcome: 'changed', note: '',
        changes: [{ kind: 'file', doc: 'rec-S2-passport', who: 'Daniel Smith', label: 'Passport copy', from: 'Daniel_Smith_Passport.pdf', to: 'Daniel_Smith_Passport_renewed.pdf' }] })
] });
/* Stage 1 after the corrections were resubmitted */
const CORRECTED = Object.assign({}, STAGE1, {
    name2En: NEW_N2.en, name2Ar: NEW_N2.ar,
    nameCheck: { name1En: ncOk(N1), name2En: ncOk(NEW_N2) },
    officers: OFFICERS.map((o) => (o.id === 'o2' ? Object.assign({}, o, { passport: 'TESTP000031' }) : o)),
    ownership: Object.assign({}, DETAILS.ownership, { rows: DETAILS.ownership.rows.map((r) => (r.id === 'S2' ? Object.assign({}, r, { d: Object.assign({}, r.d, { passport: 'TESTP000031', passportExpiry: '2036-10-12', passportDoc: 'Daniel_Smith_Passport_renewed.pdf' }) }) : r)) }),
    uploads: Object.assign({}, PASSPORTS, { 'rec-S2-passport': [{ id: 'pp-s2b', name: 'Daniel_Smith_Passport_renewed.pdf', size: 405000, type: 'application/pdf', date: '2026-11-29', progress: 100 }] })
});

/* ---------------- Stage 1 approved: name approved and reserved ---------------- */
const NAME_APPROVED = { status: 'Approved', decidedOn: '2026-11-30', decidedBy: 'Registrar of Companies',
    approved: { key: 'name1', label: 'Name 1', en: N1.en, ar: N1.ar }, reservationNo: 'RSV-2026-' + APP_ID, reservedUntil: '2027-01-29' };
const STAGE1_OK = { approvedOn: '2026-11-30', by: 'Registration team', checks: ['names', 'officers', 'shareholders', 'ubo', 'payment'] };

/* ---------------- Stage 2: generated documents (from the approved name and Stage 1 details) ---------------- */
const GEN_DOCS = [
    { key: 'gen-articles-of-association', name: 'Articles of Association', file: 'Articles_of_Association.pdf' },
    { key: 'gen-daniel-smith-individual-resolution', name: 'Daniel Smith Individual Resolution', file: 'Daniel_Smith_Individual_Resolution.pdf' },
    { key: 'gen-daniel-smith-power-of-attorney', name: 'Daniel Smith Power of Attorney', file: 'Daniel_Smith_Power_of_Attorney.pdf' },
    { key: 'gen-daniel-smith-specimen-signature', name: 'Daniel Smith Specimen Signature', file: 'Daniel_Smith_Specimen_Signature.pdf' },
    { key: 'gen-omar-hassan-individual-resolution', name: 'Omar Hassan Individual Resolution', file: 'Omar_Hassan_Individual_Resolution.pdf' },
    { key: 'gen-omar-hassan-power-of-attorney-of-general-manager', name: 'Omar Hassan Power of Attorney of General Manager', file: 'Omar_Hassan_Power_of_Attorney_of_General_Manager.pdf' },
    { key: 'gen-omar-hassan-power-of-attorney', name: 'Omar Hassan Power of Attorney', file: 'Omar_Hassan_Power_of_Attorney.pdf' },
    { key: 'gen-omar-hassan-specimen-signature', name: 'Omar Hassan Specimen Signature', file: 'Omar_Hassan_Specimen_Signature.pdf' },
    { key: 'gen-extract-of-shareholders', name: 'Extract of Shareholders', file: 'Extract_of_Shareholders.pdf' }
];
const NTR_REF = SR_PREFIX + '00032119';
const notarised = (x, i) => [{ id: 'ntr-' + NTR_REF + '-' + i, name: x.name.replace(/[^\w]+/g, '_') + '_notarised.pdf', size: 380000 + i * 23000, type: 'application/pdf', date: '2026-12-05', progress: 100, source: 'notarization', ref: NTR_REF }];
const GEN_UPLOADS = GEN_DOCS.reduce((o, x, i) => Object.assign(o, { [x.key]: notarised(x, i) }), {});
const DOC_GEN = { generatedAt: '2026-12-01', sig: 'demo', docs: GEN_DOCS, version: 1 };
const SUPPORTING = {
    lease: [{ id: 'f2', name: 'Lease_Agreement.pdf', size: 812000, date: '2026-12-05', progress: 100 }],
    twofour54: [{ id: 'f3', name: 'twofour54_Agreement.pdf', size: 530000, date: '2026-12-05', progress: 100 }]
};
/* Stage 2 as submitted */
export const STAGE2_DONE = Object.assign({}, CORRECTED, { docGen: DOC_GEN, uploads: Object.assign({}, CORRECTED.uploads, GEN_UPLOADS, SUPPORTING) });
export const NOTARIZATION_DONE = {
    id: NTR_REF, seq: 1, service: 'ONB-NT-002', parent: APP_SR, status: 'Completed', createdOn: '2026-12-01', closedOn: '2026-12-05',
    docs: GEN_DOCS.map((x) => ({ key: x.key, name: x.name })),
    slots: [{ key: 's1', date: '2026-12-02', time: '10:00 – 10:30' }, { key: 's2', date: '2026-12-03', time: '13:30 – 14:00' }, { key: 's3', date: '2026-12-04', time: '09:00 – 09:30' }],
    slotsOn: '2026-12-01', slot: 's2', bookedOn: '2026-12-01'
};

/* ---------------- What the Authority returned in Stage 2: single documents ---------------- */
export const DOC_CORRECTION = {
    stage: 2, returnedOn: '2026-12-08', dueBy: '2026-12-15', officer: 'Licensing team',
    summary: 'Your documents are almost complete. Please replace the documents below - every other document is accepted.',
    items: [
        { id: 'd1', step: 'docgen', docs: ['gen-omar-hassan-specimen-signature'], title: 'Omar Hassan Specimen Signature',
            comment: 'The notary stamp is missing on page 2. Have the specimen signature notarised again and upload the new copy.' },
        { id: 'd2', step: 'documents', docs: ['lease'], title: 'Signed Lease Copy',
            comment: 'Page 3 of the lease is not signed by the landlord. Upload the complete lease with every page signed.' }
    ]
};
const DOCS_ROUND_OPEN = { no: 2, type: 'documents', stage: 2, label: 'Document correction 1', status: 'open', returnedOn: DOC_CORRECTION.returnedOn, dueBy: DOC_CORRECTION.dueBy,
    officer: DOC_CORRECTION.officer, summary: DOC_CORRECTION.summary, items: DOC_CORRECTION.items.map((it) => logItem(it)) };

/* ---------------- Additional payment requested (fines / extra charges) ---------------- */
export const PAYMENT = {
    invoice: 'INV-2026-08841', raisedOn: '2026-12-08', dueBy: '2026-12-15',
    reason: 'During the Stage 1 review, a sixth business activity was added to your application. The NER fee you paid covers the first five activities; each additional one is charged. Stage 1 can be approved once this is paid.',
    lines: [
        { id: 'l1', category: 'Additional activity', label: 'Additional business activity - Film Production', amount: 1000,
            detail: '“Film Production” was added during the Stage 1 review - your sixth activity. The first five activities are included; each additional activity is AED 1,000.' }
    ],
    vatRate: 0,
    bank: { beneficiary: 'Creative Media Authority', bank: 'Example National Bank', iban: 'AE07 0331 2345 6789 0123 456', swift: 'EXNBAEAD', account: '1234567890123', currency: 'AED' }
};

/* ---------------- History ---------------- */
const H_SUBMIT = [
    { at: '2026-11-18', who: 'You', icon: 'send', title: 'Stage 1 submitted', text: 'NER fee paid by card · AED 10 (licence fee waived for the first year).' },
    { at: '2026-11-19', who: 'Authority', icon: 'eye', title: 'Stage 1 review started', text: 'Assigned to the Registration team.' }
];
const H_RETURNED = H_SUBMIT.concat([{ at: '2026-11-27', who: 'Authority', icon: 'flag', title: 'Stage 1 returned for correction · Correction 1', text: '4 items to correct by 11 Dec 2026.', round: 1, phase: 'returned' }]);
const H_RESUB = H_RETURNED.concat([{ at: '2026-11-29', who: 'You', icon: 'send', title: 'Corrections resubmitted · Correction 1', text: '4 of 4 items changed · 1 note for the reviewer.', round: 1, phase: 'resubmitted' }]);
const H_S1OK = H_RESUB.concat([
    { at: '2026-11-30', who: 'Authority', icon: 'check-circle', title: 'Name approved and reserved', text: N1.en + ' · reserved until 29 Jan 2027' },
    { at: '2026-11-30', who: 'Authority', icon: 'shield', title: 'Stage 1 approved', text: 'Officers, shareholders and beneficial owners verified · Stage 2 (documents) is open.' }
]);
const H_S2SUB = H_S1OK.concat([
    { at: '2026-12-01', who: 'You', icon: 'file-text', title: 'Documents generated', text: GEN_DOCS.length + ' documents for ' + N1.en + '.' },
    { at: '2026-12-01', who: 'You', icon: 'file-check', title: 'Document Notarization requested', text: NTR_REF + ' · ' + GEN_DOCS.length + ' documents to notarise.' },
    { at: '2026-12-05', who: 'Authority', icon: 'file-check', title: 'Document Notarization completed', text: NTR_REF + ' · ' + GEN_DOCS.length + ' notarised documents added to your application.' },
    { at: '2026-12-06', who: 'You', icon: 'send', title: 'Stage 2 documents submitted', text: GEN_DOCS.length + ' notarised documents · 2 supporting documents.' }
]);

/* Documents issued when the licence is granted */
export const LICENCE_DOCS = ['Business Licence BL-2219', 'Certificate of Incorporation', 'Share Certificate - Omar Hassan', 'Share Certificate - Daniel Smith', 'Register of Directors', 'Payment receipts'];

const S2 = { stage: 2, nameApproval: NAME_APPROVED, stage1: STAGE1_OK };
const S2_DONE = Object.assign({ notarization: NOTARIZATION_DONE, corrections: [CORR_ROUND_DONE] }, S2);

/* ---------------- Scenarios (predefined application states) ---------------- */
export const SCENARIOS = {
    draft: { label: 'Stage 1 · Draft', status: 'Draft', stage: 1, data: DRAFT, history: [] },
    ready: { label: 'Stage 1 · Ready to pay & submit', status: 'Draft', stage: 1, data: READY_DRAFT, history: [] },
    review: { label: 'Stage 1 · Under review', status: 'Under review', stage: 1, data: STAGE1, history: H_SUBMIT },
    correction: { label: 'Stage 1 · Returned for correction', status: 'Returned for correction', stage: 1, data: STAGE1, correction: CORRECTION, corrections: [CORR_ROUND_OPEN], history: H_RETURNED },
    resubmitted: { label: 'Stage 1 · Corrections resubmitted', status: 'Under review', stage: 1, data: CORRECTED, corrections: [CORR_ROUND_DONE], history: H_RESUB },
    payment: { label: 'Stage 1 · Additional fee due', status: 'Returned for payment', stage: 1, data: STAGE1, payment: PAYMENT,
        history: H_SUBMIT.concat([{ at: '2026-12-08', who: 'Authority', icon: 'receipt', title: 'Additional fee requested · Stage 1', text: 'Invoice ' + PAYMENT.invoice + ' - additional business activity.' }]) },
    verification: { label: 'Stage 1 · Additional fee under verification', status: 'Payment under verification', stage: 1, data: STAGE1, payment: PAYMENT,
        transfer: { date: '2026-12-09', amount: 1000, ref: 'FT26343ABCD', file: 'Transfer_receipt.pdf' },
        history: H_SUBMIT.concat([{ at: '2026-12-08', who: 'Authority', icon: 'receipt', title: 'Additional fee requested · Stage 1', text: 'Invoice ' + PAYMENT.invoice }, { at: '2026-12-09', who: 'You', icon: 'bank', title: 'Bank transfer proof submitted', text: 'AED 1,000 · ref FT26343ABCD' }]) },
    stage2: Object.assign({ label: 'Stage 2 · Documents (Stage 1 approved)', status: 'Documents required', data: CORRECTED, corrections: [CORR_ROUND_DONE], history: H_S1OK }, S2),
    stage2Review: Object.assign({ label: 'Stage 2 · Under final review', status: 'Under review', data: STAGE2_DONE, history: H_S2SUB }, S2_DONE),
    stage2Correction: Object.assign({}, S2_DONE, { label: 'Stage 2 · Documents returned', status: 'Returned for correction', data: STAGE2_DONE, correction: DOC_CORRECTION,
        corrections: [CORR_ROUND_DONE, DOCS_ROUND_OPEN], history: H_S2SUB.concat([{ at: '2026-12-08', who: 'Authority', icon: 'flag', title: 'Stage 2 returned for correction · Document correction 1', text: '2 documents to replace by 15 Dec 2026.', round: 2, phase: 'returned' }]) }),
    approved: Object.assign({}, S2_DONE, { label: 'Licence issued', status: 'Licence issued', data: STAGE2_DONE,
        history: H_S2SUB.concat([{ at: '2026-12-10', who: 'Authority', icon: 'check-circle', title: 'Stage 2 approved', text: 'Documents verified.' }, { at: '2026-12-10', who: 'Authority', icon: 'file-check', title: 'Licence issued', text: 'Licence BL-2219 issued.' }]) })
};
export const SCENARIO_KEYS = Object.keys(SCENARIOS);

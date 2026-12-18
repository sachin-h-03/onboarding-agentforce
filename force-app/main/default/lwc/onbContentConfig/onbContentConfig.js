/* =====================================================================
   CONTENT CONFIGURATION - guidelines, help texts, information messages,
   validation messages, status vocabulary and confirmation content.
   Source: prototype js/sr-definitions.js (guidelines), js/app.js
   (statuses), js/validation.js (messages), js/pages/*.js (copy).
   SAMPLE CONTENT - replace with the Authority's published text.
   ===================================================================== */

/* ---------------- Guidelines (shown on the service page and in-journey) ---------------- */
const GENERAL_DOCS = ['Upload clear, colour scans of the complete document - every page, nothing cropped.',
    'Accepted formats are PDF, PNG and JPG, up to 5 MB per file.',
    'Documents not in English or Arabic need a legal translation.',
    'Signed documents must be signed on every page where a signature is required.'];
export const GUIDELINES = [
    { key: 'names', title: 'Company & branch names', icon: 'building', items: [
        'Give two names in order of preference. The Arabic name is transliterated automatically - review it before checking availability.',
        'Both names must pass the availability check before you can submit Stage 1.',
        'There is no separate name request: the Authority reviews your names with Stage 1 and approves and reserves one of them when it approves Stage 1.',
        'If a name cannot be accepted, it comes back to you as a Stage 1 correction - change it, check availability again and resubmit.',
        'Once Stage 1 is approved the approved name is reserved and used on every generated document.',
        'Names must not be offensive or contrary to public morals.',
        'Names must not include the names of governments, international organisations or religious terms without approval.',
        'The legal form (e.g. FZ-LLC) must appear at the end of the name, and only once - do not add “Ltd” or “LLC” as well.',
        'Abbreviations must be explained in the application.',
        'Branch names must match the parent company name exactly.'] },
    { key: 'activities', title: 'Office type & business activities', icon: 'layers', items: [
        'The activities you can hold depend on the office type - a flexi desk allows a limited set.',
        'Choose one main activity. It appears first on your licence.',
        'Your first 5 activities are included. Each additional activity is AED 1,000.'] },
    { key: 'officers', title: 'Officers & shareholders', icon: 'users', items: [
        'Appoint a General Manager, at least 2 Directors and a Secretary. One person can hold several roles.',
        'Enter names exactly as they appear in the passport.',
        'Non-GCC General Managers must be sponsored for residency within 30 days of licence issuance.',
        'Corporate shareholders need a board resolution and a power of attorney for their representative.'] },
    { key: 'ownership', title: 'Ownership & beneficial owners', icon: 'pie', items: [
        'Trace every corporate shareholder up to the natural persons who own or control it.',
        'Anyone with 25% or more effective ownership is an Ultimate Beneficial Owner (UBO).',
        'If no one reaches 25%, declare who controls the company by other means, or a senior managing official.'] },
    { key: 'documents', title: 'Documents (Stage 2)', icon: 'file-text', items: ['No documents are uploaded in Stage 1. Stage 2 opens once the Authority approves Stage 1.', 'In Stage 2 your generated documents (Articles of Association, resolutions, powers of attorney, specimen signatures) are signed, notarised and uploaded in Document Generation, and the supporting documents (lease, agreements) are uploaded in Supporting Documents.'].concat(GENERAL_DOCS).concat([
        'Corporate documents issued outside the UAE must be attested or legalised.']) },
    { key: 'docgen', title: 'Document generation & notarisation', icon: 'file-check', items: [
        'Documents are generated in Stage 2, after the Authority approves Stage 1 - they carry your approved and reserved name and the approved details.',
        'Download each generated document, have it signed by the people named in it, then have it notarised.',
        'Upload the signed and notarised copy in the slot below its generated document.',
        'Prefer not to arrange the notary yourself? Request the optional Document Notarization service - the notarised copies come back to this step. Stage 2 cannot be submitted while that request is open.'] },
    { key: 'processing', title: 'Fees & processing', icon: 'receipt', items: [
        'You pay when you submit Stage 1: the NER fee (AED 10) and AED 1,000 for each business activity beyond the first 5. Stage 2 has no fee.',
        'The licence fee is waived for the first year - it is shown on the payment step but not charged.',
        'If the Authority returns your application for correction, only the flagged sections, records, fields or documents reopen - resubmit within 14 days.',
        'Processing time starts once the request is complete and paid.'] }
];
export const GUIDELINES_NOTE = 'Sample content - replace with the Authority’s published guidelines.';

/* ---------------- Status vocabulary (badges) + plain-language help ---------------- */
export const STATUS = {
    Draft: 'draft', 'Under review': 'info', 'Returned for correction': 'warning', 'Documents required': 'warning', 'Stage 1 approved': 'success', 'Returned for payment': 'warning',
    'Payment under verification': 'info', Approved: 'success', 'Licence issued': 'success', Paid: 'success', 'Pending payment': 'warning',
    /* name approval + Document Notarization sub-service */
    'Not submitted': 'neutral', 'Awaiting approval': 'info', 'Correction needed': 'danger', 'Approved & reserved': 'success',
    Submitted: 'info', 'Select a slot': 'warning', 'Appointment booked': 'info', 'In progress': 'info', Completed: 'success', Cancelled: 'neutral'
};
export const STATUS_HELP = {
    Draft: 'Saved but not yet submitted. Only you can see it. Resume any time to complete and submit.',
    'Under review': 'The Authority is reviewing your application. No action is needed from you right now.',
    'Returned for correction': 'The Authority has asked you to correct specific sections, records, fields or documents. Only those items are open for changes.',
    'Documents required': 'Stage 1 is approved and your name is reserved. Stage 2 is open: generate, sign, notarise and upload your documents, then submit them.',
    'Returned for payment': 'An additional amount is due (for example a fine or extra charges). Pay it to continue processing.',
    'Payment under verification': 'We received your bank transfer details and are matching the payment. This usually takes 1–2 working days.',
    Approved: 'Your application is approved. Your licence is being issued.',
    'Licence issued': 'Your company is registered. Download your licence and certificates.',
    'Not submitted': 'Your proposed names have not been sent to the Authority yet. Submit them from Company Information.',
    'Awaiting approval': 'The Authority is reviewing your proposed names. Keep completing your application - the names and the legal form are read-only meanwhile.',
    'Correction needed': 'The Authority could not approve your proposed names. Change them and resubmit for approval.',
    'Approved & reserved': 'A name is approved and reserved for your company. It can no longer be changed in this application.',
    'Select a slot': 'The Authority has offered notary appointment slots. Choose one in Document Generation.',
    'Appointment booked': 'Your notary appointment is booked. Attend on the chosen date - you can still change the slot until the notary starts.'
};

/* ---------------- Name approval - part of the Stage 1 review (no separate request) ---------------- */
export const NAME_APPROVAL_TEXT = {
    statusLabel: { none: 'Not submitted', Submitted: 'With Stage 1 review', Approved: 'Approved & reserved' },
    draftInfo: { kind: 'info', icon: 'info', title: 'Approved with Stage 1 - no separate name request',
        text: 'When you submit Stage 1, the Authority reviews both names and approves and reserves one of them. If a name cannot be accepted, it comes back to you as a correction.' }
};

/* Journey tracker on the home page */
export const STAGES = [
    { label: 'Application & payment', stage: 'Stage 1' }, { label: 'Review & approval', stage: 'Stage 1' },
    { label: 'Documents', stage: 'Stage 2' }, { label: 'Final review', stage: 'Stage 2' }, { label: 'Licence issued', stage: '' }];
/** Tracker position for a status in a stage (app.stage: 1 | 2) */
export function stageIndex(status, stage) {
    if (status === 'Draft') return 0;
    if (status === 'Documents required') return 2;
    if (status === 'Licence issued' || status === 'Approved') return 4;
    return stage === 2 ? 3 : 1; // under review / returned for correction
}

/* Statuses in which the Authority has sent items back to the applicant (correction mode).
   app.correction.stage says which stage the items belong to. */
export const RETURNED_STATUSES = ['Returned for correction'];
/* Stage 2 is open for the applicant (documents) */
export const STAGE2_OPEN = 'Documents required';

/* Step completion vocabulary + popover help on the tally */
export const STEP_STATUS_LABEL = { complete: 'Completed', partial: 'In progress', empty: 'Not started' };
/* Stepper wording for a section with sub-sections ({n} sub-sections, {done} completed, {open} open items) */
export const SECTION_LABEL = {
    empty: 'Not started · {n} parts',
    partial: 'In progress · {done} of {n} parts done',
    complete: 'Completed · {n} parts',
    attention: 'Required to submit · {open} open',
    submitted: 'Submitted · {n} parts',
    viewing: 'Viewing · {n} parts',
    locked: 'Locked · complete step 1',
    corrContext: 'No changes requested',
    corrPending: 'To correct · {open} open',
    corrAttention: 'Required to resubmit · {open} open',
    corrDone: 'Corrected',
    subAria: 'Sub-section {num} of section {section} {title}'
};
export const TALLY_HELP = {
    complete: 'Every required field and rule on the step is satisfied.',
    partial: 'Some information has been entered, but required items are still open. Open the checklist to see what is missing.',
    empty: 'Nothing has been entered on the step yet. All steps must be completed before you can submit.'
};

/* ---------------- Validation messages (prototype js/validation.js) ---------------- */
export const MESSAGES = {
    required: '{label} is required.',
    requiredChoice: 'Please select {article}.',
    requiredMulti: 'Select at least one {item}.',
    requiredCheckbox: 'Please confirm to continue.',
    email: 'Enter a valid email address, e.g. name@company.com.',
    url: 'Enter a valid website, e.g. www.company.com.',
    tel: 'Enter 7–15 digits without the country code.',
    number: 'Enter a number.',
    min: 'Must be at least {min}.',
    max: 'Must be no more than {max}.',
    maxBy: 'Must be no more than {max} for your space.',
    passport: 'Passport numbers contain 6–12 letters or digits.',
    arabic: 'Use Arabic characters only.',
    minlength: 'Enter at least {n} characters.',
    maxlength: 'Use {n} characters or fewer.',
    dateFuture: 'The date can’t be in the future.',
    datePast: 'The date must be in the future.',
    fileType: '“{name}” is not a {types} file.',
    fileSize: '“{name}” is {size}. The maximum size is {max} MB.',
    activitiesRequired: 'Add at least one business activity.',
    mainActivity: 'Choose one of your selected activities as the main activity.',
    uploadRequired: 'Upload {label} to continue.'
};

/* ---------------- Information messages / instructions ---------------- */
export const INFO = {
    officersResidency: 'All General Managers of companies or branches who are non-GCC nationals and Golden Visa holders must be sponsored for residency by the Authority within 30 days from the date of issuance of the business license.',
    uploadFormats: 'Acceptable file types',
    paymentGateway: 'No card details are collected on this page. In production you are redirected to the payment gateway.',
    feesIllustrative: 'Fees are calculated locally from a sample fee schedule in this demonstration.',
    licenceWaived: 'Your licence fee of {amount} is waived for the first year. It is shown for your information only - you are not asked to pay it.',
    readOnlyNotice: 'You are viewing a read-only copy of the submitted application.',
    startHere: 'Complete this step to create your request. All other steps then unlock and can be completed in any order.',
    uboDeclaration: 'I confirm that the beneficial owners identified above are complete and accurate, and I undertake to notify the Authority of any change within fifteen (15) days of its occurrence.',
    declaration: 'I confirm that the information provided in this application is true, complete and accurate, and that I am authorised to submit it on behalf of the company. I understand that providing false information may result in rejection of the application.',
    corrDeclaration: 'I confirm the corrections above are true and complete. Nothing else in the application has changed.',
    s2Declaration: 'I confirm that the uploaded documents are complete, signed by the people named in them and notarised where required, and that they match the details approved in Stage 1.',
    demoUploads: 'Files are kept in this browser session only for the demonstration - nothing is uploaded to Salesforce or any server.'
};

/* ---------------- Confirmation content ---------------- */
export const CONFIRMATION = {
    title: 'Stage 1 submitted',
    heading: 'Stage 1 of your application is submitted',
    nextSteps: [
        { paidTitle: 'Payment confirmed', unpaidTitle: 'Pay your invoice', paidText: 'Your receipt is on your application page.', unpaidText: 'Your invoice is on your application page. Review begins once it is paid.' },
        { title: 'Stage 1 review & approval', text: 'We approve and reserve one of your names and verify your officers, shareholders and beneficial owners. If something needs correcting, only those items come back to you.' },
        { title: 'Stage 2 · Documents', text: 'Once Stage 1 is approved, Stage 2 opens: generate your documents with the approved name, have them signed and notarised, and upload them with your supporting documents.' }
    ],
    stage2: {
        title: 'Stage 2 submitted', heading: 'Your documents are with the Authority',
        nextSteps: [
            { title: 'Final review', text: 'We check your notarised documents and supporting documents against the details approved in Stage 1.' },
            { title: 'Only if needed', text: 'If a document needs replacing, only that document comes back to you - nothing else reopens.' },
            { title: 'Licence issued', text: 'Your licence and certificates appear on your application page, ready to download.' }
        ]
    }
};

/* "What happens next" on the home page after submission */
export const WHAT_NEXT = {
    1: [
        { icon: 'search', state: 'is-now', tag: 'Stage 1 · In progress', title: 'Review & approval', text: 'We approve and reserve one of your names and verify your officers, shareholders and beneficial owners.' },
        { icon: 'flag', state: 'is-maybe', tag: 'Only if needed', title: 'Corrections', text: 'If something must change, just those sections, records, fields or documents come back to you - nothing else reopens.' },
        { icon: 'file-text', state: 'is-later', tag: 'Stage 2', title: 'Documents', text: 'Generate your documents with the approved name, have them signed and notarised, and upload them here.' },
        { icon: 'file-check', state: 'is-later', tag: 'Last step', title: 'Licence issued', text: 'Your licence and certificates appear on this page, ready to download.' }
    ],
    2: [
        { icon: 'search', state: 'is-now', tag: 'Stage 2 · In progress', title: 'Final review', text: 'We check your notarised and supporting documents against the details approved in Stage 1.' },
        { icon: 'flag', state: 'is-maybe', tag: 'Only if needed', title: 'Document corrections or extra payment', text: 'If a document must be replaced or an extra fee is due, only that comes back to you here.' },
        { icon: 'file-check', state: 'is-later', tag: 'Last step', title: 'Licence issued', text: 'Your licence and certificates appear on this page, ready to download.' }
    ]
};

/* Support contacts (generic placeholders) */
export const SUPPORT = { phone: '+97100000000', email: 'onboarding@example.com', team: 'Registration team', initials: 'RT', replyTime: 'We reply within one working day.' };
/* ---------------- In-app guidance (c-guided-tour) ----------------
   Pure data, passed to the generic c-guided-tour by the portal. Targets:
     '[data-guide="…"]'  - an element in the portal's own template
     { key: 'help' }     - resolved by the portal (asks c-onb-header for its Help button)
     no target           - a centred card (welcome / wrap-up)
   Bump `storageKey` to show a changed tour again to people who have already seen it. */
export const GUIDED_TOURS = {
    application: {
        title: 'Company Registration',
        storageKey: 'cma.onb.tour.application.v3',
        steps: [
            { id: 'welcome', title: 'Welcome to your application',
                body: 'A one-minute tour of how this application works. Leave at any time - you can replay it from Help.' },
            { id: 'stepper', target: '[data-guide="stepper"]', placement: 'right', title: 'Your application at a glance',
                body: 'Every section of your application with its status.',
                bullets: ['Complete step 1 first - it decides which sections you need.', 'After that, work on the sections in any order.'] },
            { id: 'step-header', target: '[data-guide="step-header"]', title: 'What this step needs',
                body: 'A short explanation and the guidelines for the step you are on. Open the guidelines whenever you are unsure.' },
            { id: 'step-body', target: '[data-guide="step-body"]', title: 'Fill in your details',
                body: 'Answers are checked as you go. If you change a set-up answer later, we show exactly what changes before anything is applied.' },
            { id: 'actions', target: '[data-guide="actions"]', placement: 'top', title: 'Save and move on',
                bullets: ['Save as draft at any time - nothing is lost.', 'Save & next takes you to the next section.', 'The checklist shows what is still open before you submit.'] },
            { id: 'help', target: { key: 'help' }, placement: 'bottom', title: 'Help is always here',
                body: 'Guidelines, your case officer and onboarding support - and this tour, if you want to see it again.' },
            { id: 'done', title: 'You are ready to start',
                bullets: ['Stage 1: complete your details, names, officers, shareholders and beneficial owners, then pay the AED 10 NER fee and submit.', 'The Authority approves your name and verifies the people behind the company - no separate name request.', 'Stage 2 then opens: generate your documents with the approved name, sign, notarise and upload them.'] }
        ]
    },
    corrections: {
        title: 'Corrections',
        storageKey: 'cma.onb.tour.corrections.v2',
        steps: [
            { id: 'welcome', title: 'Only what the Authority asked for is open',
                body: 'Everything else stays exactly as you submitted it. Here is how to work through the requested items.' },
            { id: 'items', target: '[data-guide="corr-items"]', placement: 'left', title: 'Your to-do list',
                body: 'Each item the Authority flagged - a section, a single record such as one shareholder, a field or a document - with its comment. Select one to go straight to it.' },
            { id: 'stepper', target: '[data-guide="stepper"]', placement: 'right', title: 'Flagged sections',
                body: 'Sections with requested items are marked. The others are read-only, for reference.' },
            { id: 'step-body', target: '[data-guide="step-body"]', title: 'Correct, upload or reply',
                bullets: ['Change the flagged detail or upload the requested file.', 'For details, you can instead explain to the reviewer why no change is needed.'] },
            { id: 'actions', target: '[data-guide="actions"]', placement: 'top', title: 'Send it back when every item is done',
                body: 'Save your progress any time. “Review & resubmit” sends only your changes to the Authority.' },
            { id: 'help', target: { key: 'help' }, placement: 'bottom', title: 'Questions about a request?',
                body: 'Ask your case officer from Help - and replay this tour from there too.' }
        ]
    }
};
export const TOUR_LABELS = { next: 'Next', back: 'Back', done: 'Got it', skip: 'Skip tour', close: 'Close tour', stepOf: '{n} of {total}' };

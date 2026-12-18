/* =====================================================================
   SERVICE CONFIGURATION - the journey the portal renders.

   The journey is configured in Salesforce custom metadata:
     Onb_Service__mdt        service header, name approval, notarization, document defaults, numbering
     Onb_Stage__mdt          the two stages
     Onb_Step__mdt           steps (type, stage, conditions, intro, grouping into numbered sections)
     Onb_Section__mdt        sub-sections of form steps (title, description, alert, condition)
     Onb_Field_Rule__mdt     fields of every form (step forms, officer, beneficial owner, payment)
     Onb_Option__mdt         options of set-up questions, dropdowns, radios, countries, dial codes, roles
     Onb_Document_Rule__mdt  document uploads
     Onb_Driver__mdt / Onb_Entity_Type__mdt / Onb_Fee__mdt   set-up questions, entity types, fees
     Business_Activity__c    activity catalogue (records)
   OnbJourneyService builds the exports below from them.

   Signed-in applicants and the Authority's review screen fetch the journey from Salesforce and call
   applyJourney() before the application is shown. Guests and the static build use journeySeed.js, a copy
   generated from the same metadata (node scripts/onb/pull-journey.mjs).

   applyJourney() replaces the contents of the exported objects and arrays in place, so every module that
   imported them sees the new journey. A module that derives a value from them when it loads registers
   onJourney(fn) to derive it again.

   Condition shapes:
     when:   { entity: ['branch-uae','branch-foreign'] }  - every key must match one of the
             listed codes; keys are driving-factor answers OR ordinary field values.
     showIf: { field: 'x', equals: 'y' | ['y','z'] }      - field-level visibility
     optionsBy: { field: 'zone', map: { zoneValue: [...] } } - dependent dropdown
   step.type: drivers | form | officers | share-capital | ubo | review | payment | doc-generation | documents
   assumed: true → "Proposed" stage badge;  stage: 2 → Stage 2 (documents), opens once Stage 1 is approved.
   ===================================================================== */
import SEED from './journeySeed';

const clone = (x) => JSON.parse(JSON.stringify(x));
const J = clone(SEED);

export const SERVICE = J.SERVICE;
export const STAGE_INFO = J.STAGE_INFO;
export const COUNTRIES = J.COUNTRIES;
export const GCC = J.GCC;
export const DIAL = J.DIAL;
export const ROLES = J.ROLES;
export const QUESTIONS = J.QUESTIONS;
export const FACILITY_LABEL = J.FACILITY_LABEL;
export const DOCUMENT_DEFAULTS = J.DOCUMENT_DEFAULTS;
export const DEFINITION = J.DEFINITION;
export const NAME_APPROVAL = J.NAME_APPROVAL;
export const NOTARIZATION_SERVICE = J.NOTARIZATION_SERVICE;
export const OFFICER_FIELDS = J.OFFICER_FIELDS;
export const UBO_FIELDS = J.UBO_FIELDS;
export const PAYMENT_FIELD = J.PAYMENT_FIELD;
export const PRICING = J.PRICING;
export const ACTIVITIES = J.ACTIVITIES;

/* Which guideline group is shown inline on each step. The step entries come from the journey; the screens
   that are not journey steps (resubmission, Stage 2 submission) are fixed here. */
const SCREEN_GUIDES = { resubmit: 'processing', s2submit: 'documents' };
export const STEP_GUIDE = Object.assign(J.STEP_GUIDE, SCREEN_GUIDES);

const LIVE = { SERVICE, STAGE_INFO, COUNTRIES, GCC, DIAL, ROLES, QUESTIONS, FACILITY_LABEL, DOCUMENT_DEFAULTS, DEFINITION,
    NAME_APPROVAL, NOTARIZATION_SERVICE, OFFICER_FIELDS, UBO_FIELDS, PAYMENT_FIELD, PRICING, ACTIVITIES, STEP_GUIDE };

let version = SEED.version || 'seed';
const listeners = [];

/** The version of the journey in use: 'seed' for the built-in copy, else the version Salesforce gave. */
export function journeyVersion() { return version; }

/** Run fn whenever another journey is applied (to derive module-level values again). */
export function onJourney(fn) { if (typeof fn === 'function') listeners.push(fn); }

function replaceIn(target, src) {
    if (Array.isArray(target)) {
        target.splice(0, target.length, ...(Array.isArray(src) ? src : []));
        return;
    }
    Object.keys(target).forEach((k) => { delete target[k]; });
    Object.assign(target, src || {});
}

/**
 * Use the journey Salesforce built (OnbJourneyService). journey: the exports by name, plus version.
 * Accepts a JSON string. A part the journey does not carry keeps its current value.
 * Returns true when the journey changed.
 */
export function applyJourney(journey) {
    let cfg = journey;
    if (typeof cfg === 'string') {
        try { cfg = JSON.parse(cfg); } catch (e) { return false; }
    }
    if (!cfg || !cfg.DEFINITION || !Array.isArray(cfg.DEFINITION.steps)) return false;
    const next = cfg.version || 'unversioned';
    if (next === version) return false;
    Object.keys(LIVE).forEach((k) => {
        if (cfg[k] !== undefined && cfg[k] !== null) replaceIn(LIVE[k], clone(cfg[k]));
    });
    Object.assign(STEP_GUIDE, SCREEN_GUIDES);
    version = next;
    listeners.forEach((fn) => { try { fn(); } catch (e) { /* a listener must not stop the others */ } });
    return true;
}

/* ------------------------------------------------------------------ */
/* Passport reader (IDP) helpers shared by owners (c/onbOwnership) and */
/* officers (c/onbPassportReader). Same flow as the visa services      */
/* design: upload → read → fill → customer checks → add rest.          */
/* On a real request the passport is read by AI in Salesforce (P4,     */
/* c/onbAiFiles → Onb_Read_Document); elsewhere (sample data, static   */
/* build) the reading is simulated with the demo scenarios below.      */
/* ------------------------------------------------------------------ */
export const MOCK_TODAY = '2026-12-07';
export const PP_STAGES = ['Uploading', 'Reading', 'Extracting details', 'Checking'];
export const PP_FIELDS = [ // form field ← passport line (order = how they appear on the data page)
    { k: 'lastName', label: 'Surname' }, { k: 'firstName', label: 'Given names' }, { k: 'nationality', label: 'Nationality' },
    { k: 'dob', label: 'Date of birth' }, { k: 'passport', label: 'Passport No.' }, { k: 'passportExpiry', label: 'Date of expiry' }
];
const PP_PERSON = { lastName: 'SHARMA', firstName: 'PRIYA', nationality: 'INDIAN', dob: '1988-11-23', passport: 'Z4821937', passportExpiry: '2031-08-14' };
export const PP_SCENARIOS = [
    { id: 'clear', label: 'Clear scan', tone: 'positive' },
    { id: 'check', label: 'Hard-to-read name', tone: 'negative' },
    { id: 'expired', label: 'Expired passport', tone: 'negative' },
    { id: 'unreadable', label: 'Unreadable photo', tone: 'negative' }
];
export const PP_REAL_LOW = 0.85; // below this confidence a value read by AI is marked "Please check"
export const PP_MAX_MB = 10;

const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
export const ppDate = (iso) => { const p = String(iso || '').split('-'); return p.length === 3 ? p[2] + ' ' + MON[+p[1] - 1] + ' ' + p[0] : iso; };
export const titleCase = (s) => String(s || '').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
const NATIONALITY = {
    INDIAN: 'India', PAKISTANI: 'Pakistan', BANGLADESHI: 'Bangladesh', 'SRI LANKAN': 'Sri Lanka', NEPALESE: 'Nepal', FILIPINO: 'Philippines',
    EMIRATI: 'United Arab Emirates', SAUDI: 'Saudi Arabia', 'SAUDI ARABIAN': 'Saudi Arabia', OMANI: 'Oman', KUWAITI: 'Kuwait', BAHRAINI: 'Bahrain', QATARI: 'Qatar',
    EGYPTIAN: 'Egypt', JORDANIAN: 'Jordan', LEBANESE: 'Lebanon', SYRIAN: 'Syria', IRAQI: 'Iraq', IRANIAN: 'Iran', TURKISH: 'Turkey', MOROCCAN: 'Morocco', TUNISIAN: 'Tunisia', SUDANESE: 'Sudan',
    BRITISH: 'United Kingdom', IRISH: 'Ireland', FRENCH: 'France', GERMAN: 'Germany', ITALIAN: 'Italy', SPANISH: 'Spain', DUTCH: 'Netherlands', RUSSIAN: 'Russia', SWISS: 'Switzerland',
    AMERICAN: 'United States', CANADIAN: 'Canada', AUSTRALIAN: 'Australia', 'NEW ZEALANDER': 'New Zealand', 'SOUTH AFRICAN': 'South Africa', NIGERIAN: 'Nigeria', KENYAN: 'Kenya',
    CHINESE: 'China', TAIWANESE: 'Taiwan', JAPANESE: 'Japan', KOREAN: 'South Korea', SINGAPOREAN: 'Singapore', MALAYSIAN: 'Malaysia', INDONESIAN: 'Indonesia', THAI: 'Thailand'
};
/** Country name for a nationality as printed on a passport ("INDIAN" → "India"). */
export const nationalityOf = (raw) => { const k = String(raw || '').toUpperCase().trim(); return NATIONALITY[k] || NATIONALITY[k.replace(/ CITIZEN$/, '')] || titleCase(raw); };

/** Form value for a passport line. */
function formValue(k, raw) {
    return k === 'firstName' || k === 'lastName' ? titleCase(raw) : k === 'nationality' ? nationalityOf(raw) : raw;
}

/** Simulated OCR result: { fields: { k: { value (form), raw (printed), low } }, warning }. who = 'owner' | 'officer'. */
export function readPassport(scn, who) {
    const P = { ...PP_PERSON }, low = {};
    if (scn === 'unreadable') return { fields: {}, warning: { kind: 'warning', title: 'We couldn’t read this passport', text: 'The photo is too dark or blurred. Retake it in good light with the whole data page visible, or enter the details yourself.' } };
    if (scn === 'check') { P.lastName = 'SHARNA'; low.lastName = true; low.dob = true; }
    if (scn === 'expired') { P.passport = 'K7654321'; P.passportExpiry = '2024-02-10'; }
    const fields = {};
    PP_FIELDS.forEach((f) => {
        const raw = P[f.k];
        fields[f.k] = { value: formValue(f.k, raw), raw: f.k === 'dob' || f.k === 'passportExpiry' ? ppDate(raw) : raw, low: !!low[f.k] };
    });
    const warning = P.passportExpiry < MOCK_TODAY
        ? { kind: 'danger', title: 'This passport expired on ' + ppDate(P.passportExpiry), text: 'Upload the ' + (who || 'owner') + '’s current, valid passport. An expired passport can’t be accepted.', blocking: true } : null;
    return { fields, warning };
}

/**
 * The result of a real AI read (c/onbAiFiles.readDocument) as the reader shows it:
 * { fields: { k: { value, raw, low } }, src: { k: 'filled' | 'check' }, warning, docId, issues }.
 */
export function fromReadResult(res) {
    const fields = {}, src = {}, got = (res && res.fields) || {};
    PP_FIELDS.forEach((f) => {
        const r = got[f.k];
        if (!r || !r.value) return;
        const raw = String(r.value).trim();
        const low = Number(r.confidence) < PP_REAL_LOW;
        fields[f.k] = { value: formValue(f.k, raw), raw: f.k === 'dob' || f.k === 'passportExpiry' ? ppDate(raw) : raw, low };
        src[f.k] = low ? 'check' : 'filled';
    });
    let warning = null;
    const checks = (res && res.checks) || [];
    const block = checks.find((c) => c.blocking);
    if (res && res.error) {
        warning = { kind: 'warning', title: 'We couldn’t read this passport automatically', text: 'Enter the details yourself, or upload a sharper photo of the data page. (' + res.error + ')' };
    } else if (block) {
        warning = { kind: 'danger', title: block.code === 'EXPIRED' ? 'This passport has expired' : 'This doesn’t look like a passport', text: block.text, blocking: true };
    } else {
        const warn = checks.filter((c) => c.severity === 'warning');
        if (warn.length) warning = { kind: 'warning', title: warn[0].code === 'NAME_MISMATCH' ? 'Check the name' : 'Check this passport', text: warn.map((c) => c.text).join(' ') };
    }
    return { fields, src, warning, docId: res && res.documentId && !res.error ? res.documentId : '', issues: ((res && res.issues) || []).slice(0, 3) };
}

/** Demo scenario picked from a file name (static build / sample data). */
export function scenarioFromFile(name) {
    const n = String(name || '').toLowerCase();
    if (/expired|old/.test(n)) return 'expired';
    if (/dark|unread/.test(n)) return 'unreadable';
    if (/blur|glare|check/.test(n)) return 'check';
    return 'clear';
}

/** Machine-readable zone lines of the simulated passport. */
export function mrzLines(f) {
    const pad = (s, n) => (s + '<'.repeat(n)).slice(0, n);
    const v = (k) => String((f[k] && f[k].raw) || '').toUpperCase().replace(/[^A-Z0-9]/g, '<');
    return [pad('P<IND' + v('lastName') + '<<' + v('firstName'), 44), pad(v('passport') + '<0IND' + (f.dob ? '881123' : '') + '2F' + (f.passportExpiry ? '310814' : ''), 44)];
}

/** Why a file can't be used, or '' when it can. */
export function rejectReason(file) {
    const okType = /\.(pdf|jpe?g|png)$/i.test(file.name), mb = file.size / 1048576;
    return !okType ? file.name + ' is not a PDF, JPG or PNG file.' : mb > PP_MAX_MB ? file.name + ' is larger than 10 MB.' : '';
}

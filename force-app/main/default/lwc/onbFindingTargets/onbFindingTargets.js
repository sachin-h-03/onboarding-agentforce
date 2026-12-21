/**
 * c/onbFindingTargets - from a review copilot finding to the item the applicant has to correct.
 *
 * Item ids are the ones of c-onb-review-console: s:<step> section · f:<step>:<field> · d:<step>:<document> ·
 * r:<step>:<record>. Only items of the stage under review are offered, because only those can be returned.
 *
 * Rule findings name their subject (the key is CODE:subject), so their item is certain. AI observations are matched on
 * their wording; without a clear match nothing is guessed and the officer chooses the item.
 */

/* Words that say nothing about which item is meant */
const STOP = new Set(('a an and are as at be but by company copy details document documents english arabic for from has have in information is it its may ' +
    'name names no not number of on or other potential potentially proposed requiring require section signed that the their this to was which with your').split(' '));
const stem = (w) => w.slice(0, 6); // regulated / regulatory / regulation
const tokens = (s) => [...new Set(String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w)).map(stem))];
const flat = (s) => ' ' + String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim() + ' ';

/** What can be returned, from the sections of the console: [{ value, label, kind, step, stepType, group, recordId }] */
export function returnOptions(sections) {
    const out = [];
    (sections || []).forEach((sec) => {
        const base = { step: sec.key, stepType: sec.type, group: sec.title };
        out.push({ ...base, value: 's:' + sec.key, label: 'Whole section: ' + sec.title, name: sec.title, kind: 'section' });
        sec.records.forEach((rc) => out.push({ ...base, value: rc.whole.id, label: rc.name + ' (' + rc.kind + ')', name: rc.name, kind: 'record', recordId: rc.id }));
        sec.rows.forEach((r) => out.push({ ...base, value: r.id, label: r.label, name: r.label, kind: r.isDoc ? 'document' : 'field' }));
    });
    return out;
}

/** The item a finding belongs to, or '' when it is not clear. data: the submitted application */
export function suggestItem(finding, options, data) {
    const [code, ...rest] = String(finding.key || '').split(':'), subject = rest.join(':');
    const pick = (test) => { const o = options.filter(test)[0]; return o ? o.value : ''; };
    const section = (type) => pick((o) => o.kind === 'section' && o.stepType === type);
    const record = (type, id) => (id ? pick((o) => o.kind === 'record' && o.stepType === type && o.recordId === id) : '');
    const field = (name) => pick((o) => o.kind === 'field' && o.value.split(':')[2] === name);

    if (finding.source !== 'AI') {
        switch (code) {
            case 'OWN_TOTAL': case 'OWN_SUBTOTAL': case 'UBO_NONE': case 'HOLDERS_MISMATCH': return section('share-capital');
            case 'OWNER_PEP': case 'PASSPORT_EXPIRED': case 'PASSPORT_EXPIRING': case 'PASSPORT_MISMATCH': return record('share-capital', subject);
            case 'OFFICER_NOT_OWNER': return record('officers', subject);
            case 'GM_MISSING': return section('officers');
            case 'MAIN_ACTIVITY': return field('activities');
            case 'NAMES_SAME': return field('name2En');
            default:
        }
        if (code.indexOf('DOC_') === 0) {
            const doc = finding.requirementKey && pick((o) => o.kind === 'document' && o.value.split(':')[2] === finding.requirementKey);
            return doc || ownerOfDocument(finding.documentId, options, data);
        }
    }
    return matchWording(finding, options);
}

/** A passport is filed on the person it belongs to */
function ownerOfDocument(documentId, options, data) {
    if (!documentId) return '';
    const d = data || {}, has = (x) => !!x && x.passportDocId === documentId;
    const row = (((d.ownership || {}).rows) || []).filter((r) => has(r.d))[0], off = (d.officers || []).filter(has)[0];
    const find = (type, rec) => (rec ? options.filter((o) => o.kind === 'record' && o.stepType === type && o.recordId === rec.id)[0] : null);
    const o = find('share-capital', row) || find('officers', off);
    return o ? o.value : '';
}

function matchWording(finding, options) {
    const title = tokens(finding.title), text = tokens(finding.explanation), titleFlat = flat(finding.title), textFlat = titleFlat + flat(finding.explanation);
    const scored = [];
    options.filter((o) => o.kind !== 'record').forEach((o) => {
        const words = tokens(o.name);
        if (!words.length) return;
        const inTitle = words.filter((w) => title.includes(w)).length, inText = words.filter((w) => !title.includes(w) && text.includes(w)).length;
        const cover = (inTitle + inText) / words.length;
        // a section is named in passing more often than in full; a document or field must be mostly named
        const score = (inTitle * 3 + inText) * (o.kind === 'section' ? Math.max(cover, cover ? 0.5 : 0) : cover);
        if (score >= 1.5) scored.push({ value: o.value, score: score + (o.kind === 'section' ? 0 : 0.1) });
    });
    // people and companies named in full: one → that record, several of one section → the section
    const named = options.filter((o) => o.kind === 'record' && flat(o.name).trim() && textFlat.includes(flat(o.name)));
    ['share-capital', 'officers', 'ubo'].forEach((type, i) => {
        const hit = named.filter((o) => o.stepType === type);
        if (!hit.length) return;
        const sec = options.filter((o) => o.kind === 'section' && o.stepType === type)[0];
        const score = (hit.some((o) => titleFlat.includes(flat(o.name))) ? 10 : 4) - i * 0.1;
        scored.push({ value: hit.length === 1 ? hit[0].value : (sec && sec.value) || hit[0].value, score });
    });
    scored.sort((a, b) => b.score - a.score);
    // two items equally likely: not clear, the officer chooses
    if (!scored.length || (scored[1] && scored[1].score === scored[0].score && scored[1].value !== scored[0].value)) return '';
    return scored[0].value;
}

/** The wording of a finding, without notes meant for the officer */
export function findingWording(finding) {
    return String(finding.explanation || '').split('\n').filter((l) => l && !/^Evidence:/.test(l)).join(' ')
        .replace(/\s*\(file [^()]*(?:\([^()]*\)[^()]*)*, read by AI\)\s*$/, '').trim();
}
/**
 * The comment a finding starts with. Rule findings state a fact the applicant can act on. AI observations and the
 * politically-exposed-person check are written for the officer, so those start empty: their wording is one click away,
 * never sent unread.
 */
export function suggestComment(finding) {
    return finding.source === 'AI' || /^OWNER_PEP/.test(finding.key || '') ? '' : findingWording(finding);
}

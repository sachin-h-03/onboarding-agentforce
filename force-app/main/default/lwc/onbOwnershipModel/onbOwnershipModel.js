/* =====================================================================
   Ownership structure - share capital register + multi-level owners.
   Pure logic ported unchanged from the prototype js/ownership.js
   (Model / analyse / SCHEMA / SAMPLE). Rendering lives in c-onb-ownership.

   Rules:
   • Direct shareholders hold shares in share classes; their % is DERIVED
     from value held (shares × nominal) ÷ total issued value.
   • Deeper owners hold an explicit % of their parent entity.
   • Every share class must be 100% allocated.
   • Each corporate owner must be traced to 100% unless listed / govt-owned.
   • Direct shareholders match the set-up answer "Who will own the company?"
     (holders): people only, companies only, or at least one of each. Owners
     deeper in the structure may be either. Same rule in Apex: OnbShareholderRule.
   • UBO = individual whose effective ownership ≥ 25%.
   ===================================================================== */
import { COUNTRIES, QUESTIONS } from "c/onbServiceConfig";

export const CID = "C1", THRESH = 25;
const num = (x) => Number(x) || 0;
export const fmtN = (n) => Number(n).toLocaleString("en-US");
export const fp = (n) => Math.round(n * 100) / 100 + "%";
const clone = (o) => JSON.parse(JSON.stringify(o));

/* ------------------------------ data ------------------------------ */
export const LISTS = {
  CLASS_TYPES: ['Ordinary', 'Preference', 'Other - Investor', 'Other - Employee', 'Other - Management', 'Other - Deferred'],
  CURRENCIES: ['AED - UAE dirham', 'USD - US dollar', 'EUR - Euro', 'GBP - Pound sterling'],
  YN: ['Yes', 'No'],
  RESIDENCY: ['Resident', 'Non-Resident']
};
const COUNTRIES_FN = () => COUNTRIES;

/* Owner form schema (subset of the reference schema - extend from Custom Metadata in Salesforce) */
export const SCHEMA = {
  individual: [
    { title: 'Personal details', fields: [
      { k: 'firstName', l: 'First name (English)', req: true },
      { k: 'lastName', l: 'Last name (English)', req: true },
      { k: 'nationality', l: 'Nationality', t: 'select', o: 'COUNTRIES', req: true },
      { k: 'dob', l: 'Date of birth', t: 'date', req: true }
    ] },
    { title: 'Identification & contact', fields: [
      { k: 'passport', l: 'Passport number', req: true },
      { k: 'passportExpiry', l: 'Passport expiry date', t: 'date' },
      { k: 'email', l: 'Email address', t: 'email', req: true },
      { k: 'residency', l: 'Residency type', t: 'select', o: 'RESIDENCY', req: true },
      { k: 'emiratesId', l: 'Emirates ID', req: true, showIf: { k: 'residency', eq: 'Resident' } }
    ] },
    { title: 'Compliance', fields: [
      { k: 'pep', l: 'Is this person currently or previously a politically exposed person (PEP)?', t: 'yesno', req: true, full: true },
      { k: 'pepDetails', l: 'PEP position, country and period', req: true, full: true, showIf: { k: 'pep', eq: 'Yes' } }
    ] }
  ],
  corporate: [
    { title: 'Corporate details', fields: [
      { k: 'corporateName', l: 'Corporate entity name', req: true, full: true },
      { k: 'regCountry', l: 'Country of registration', t: 'select', o: 'COUNTRIES', req: true },
      { k: 'tradeLicense', l: 'Trade licence / registration no.', req: true },
      { k: 'listed', l: 'Is the company publicly listed on a stock exchange?', t: 'yesno', req: true, full: true },
      { k: 'exchange', l: 'Stock exchange & ticker', req: true, showIf: { k: 'listed', eq: 'Yes' } },
      { k: 'govOwned', l: 'Is the company wholly owned by a Local or Federal Government?', t: 'yesno', req: true, full: true }
    ] },
    { title: 'Authorised representative', fields: [
      { k: 'repName', l: 'Representative full name', req: true },
      { k: 'repEmail', l: 'Representative email', t: 'email', req: true }
    ] }
  ]
};
export const optionsOf = (f) => (f.o === 'COUNTRIES' ? COUNTRIES_FN() : LISTS[f.o] || f.o || []);
export const shown = (f, d) => !f.showIf || d[f.showIf.k] === f.showIf.eq;
export const fullName = (kind, d) => kind === 'individual' ? [d.firstName, d.lastName].map((x) => (x || '').trim()).filter(Boolean).join(' ') : (d.corporateName || '').trim();
export function missingFields(kind, d) {
  const out = [];
  (SCHEMA[kind] || []).forEach((s) => s.fields.forEach((f) => { if (shown(f, d) && f.req && !String(d[f.k] == null ? '' : d[f.k]).trim()) out.push(f.l); }));
  return out;
}

/* ---------------- who may hold shares directly (set-up answer "holders") ---------------- */
const HOLDER_KINDS = { individuals: ['individual'], corporates: ['corporate'], mixed: ['individual', 'corporate'] };
const KIND_WORD = { individual: 'individual', corporate: 'company' };
/** Kinds allowed as direct shareholders. Not answered / not asked (branches): both. */
export const holderKinds = (holders) => HOLDER_KINDS[holders] || HOLDER_KINDS.mixed;
export function holdersLabel(holders) {
  const q = QUESTIONS.find((x) => x.key === 'holders'), o = q && q.options.find((x) => x.v === holders);
  return o ? o.label : holders;
}

/* Sample structure for "Load sample structure" (2 classes, indirect UBO, nested trust) */
export const SAMPLE = {
  classes: [
    { id: 'K1', type: 'Ordinary', nominal: 10, authorized: 1000, issued: 100, currency: 'AED - UAE dirham' },
    { id: 'K2', type: 'Preference', nominal: 100, authorized: 100, issued: 10, currency: 'AED - UAE dirham' }
  ],
  rows: [
    { id: 'S1', parentId: CID, kind: 'individual', role: 'General Manager', holdings: [{ classId: 'K1', shares: 40 }], d: { firstName: 'Omar', lastName: 'Hassan', nationality: 'United Arab Emirates', dob: '1985-02-11', passport: 'TESTP000002', email: 'omar.hassan@example.com', residency: 'Resident', emiratesId: '784-1985-1234567-1', pep: 'No' } },
    { id: 'S2', parentId: CID, kind: 'individual', role: 'Director', holdings: [{ classId: 'K1', shares: 20 }, { classId: 'K2', shares: 5 }], d: { firstName: 'Daniel', lastName: 'Smith', nationality: 'India', dob: '1988-07-03', passport: 'TESTP000003', email: 'daniel.smith@example.com', residency: 'Resident', emiratesId: '784-1988-7654321-1', pep: 'No' } },
    { id: 'S3', parentId: CID, kind: 'corporate', role: 'Corporate shareholder', holdings: [{ classId: 'K1', shares: 40 }, { classId: 'K2', shares: 5 }], d: { corporateName: 'Silverline Technologies Ltd.', regCountry: 'Taiwan', tradeLicense: 'TW-558120', listed: 'No', govOwned: 'No', repName: 'Rajesh Kumar', repEmail: 'k@gmail.com' } },
    { id: 'S3a', parentId: 'S3', kind: 'individual', role: 'Founder', share: 60, holdings: [], d: { firstName: 'Mei Lin', lastName: 'Chen', nationality: 'Taiwan', dob: '1979-11-20', passport: 'TW9921034', email: 'meilin.chen@example.com', residency: 'Non-Resident', pep: 'No' } },
    { id: 'S3b', parentId: 'S3', kind: 'corporate', role: 'Trust', share: 40, holdings: [], d: { corporateName: 'Harbour Family Trust', regCountry: 'United Kingdom', tradeLicense: 'JE-11873', listed: 'No', govOwned: 'No', repName: 'Anita Kumar', repEmail: 'anita.kumar@example.com' } },
    { id: 'S3b1', parentId: 'S3b', kind: 'individual', role: 'Beneficiary', share: 50, holdings: [], d: { firstName: 'Rajesh', lastName: 'Kumar', nationality: 'India', dob: '1975-05-14', passport: 'IND33LAX', email: 'k@gmail.com', residency: 'Non-Resident', pep: 'No' } },
    { id: 'S3b2', parentId: 'S3b', kind: 'individual', role: 'Beneficiary', share: 50, holdings: [], d: { firstName: 'Anita', lastName: 'Kumar', nationality: 'India', dob: '1978-09-02', passport: 'IND48KQP', email: 'anita.kumar@example.com', residency: 'Non-Resident', pep: 'No' } }
  ]
};

/* ------------------------------ model ------------------------------ */
export class Model {
  /** @param holders the set-up answer: individuals | corporates | mixed; blank = no restriction */
  constructor(state, companyName, holders) {
    this.uid = 200; this.hist = []; this.holders = holders || '';
    this.load(state, companyName);
  }
  load(state, companyName) {
    state = state || {};
    this.classes = clone(state.classes || []);
    this.rows = clone(state.rows && state.rows.length ? state.rows : [{ id: CID, parentId: null, kind: 'company', name: companyName || 'Proposed company', share: 100, role: 'Free zone company', holdings: [], d: {} }]);
    if (companyName && this.rows[0]) this.rows[0].name = companyName;
    this.rows.forEach((r) => { r.holdings = r.holdings || []; r.d = r.d || {}; if (r.kind !== 'company') r.name = fullName(r.kind, r.d) || r.name; });
    this.R();
  }
  toJSON() { this.R(); return { classes: clone(this.classes), rows: clone(this.rows) }; }
  cls(id) { return this.classes.find((c) => c.id === id); }
  totalValue() { return this.classes.reduce((a, c) => a + num(c.issued) * num(c.nominal), 0); }
  heldValue(r) { return (r.holdings || []).reduce((a, h) => { const c = this.cls(h.classId); return a + (c ? num(h.shares) * num(c.nominal) : 0); }, 0); }
  R() { const t = this.totalValue(); this.rows.forEach((r) => { if (r.parentId === CID) r.share = t ? (this.heldValue(r) / t) * 100 : 0; }); return this.rows; }
  by() { return Object.fromEntries(this.R().map((r) => [r.id, r])); }
  kids(id) { return this.R().filter((r) => r.parentId === id); }
  sumKids(id) { return this.kids(id).reduce((a, r) => a + num(r.share), 0); }
  allocShares(c, excl) { return this.rows.filter((r) => r.parentId === CID && r.id !== excl).reduce((a, r) => a + (r.holdings || []).filter((h) => h.classId === c.id).reduce((x, h) => x + num(h.shares), 0), 0); }
  remaining(c, excl) { return num(c.issued) - this.allocShares(c, excl); }
  eff() { const m = {}, b = this.by(); const f = (r) => m[r.id] != null ? m[r.id] : (m[r.id] = !r.parentId ? 100 : (f(b[r.parentId]) * num(r.share)) / 100); this.R().forEach(f); return m; }
  desc(id) { const s = new Set([id]); let grew = true; while (grew) { const n = s.size; this.R().forEach((r) => { if (s.has(r.parentId)) s.add(r.id); }); grew = s.size > n; } return s; }
  /** The company itself is offered only to owners that may be direct shareholders (or already are). */
  validParents(id) {
    const d = this.desc(id), n = this.by()[id], direct = n.parentId === CID || this.canHold(n.kind);
    return this.R().filter((r) => r.kind !== 'individual' && !d.has(r.id) && (r.id !== CID || direct));
  }
  canHold(kind) { return holderKinds(this.holders).includes(kind); }
  /** Kinds the set-up answer asks for that no direct shareholder has yet */
  missingKinds() {
    if (!HOLDER_KINDS[this.holders]) return [];
    const have = this.kids(CID).map((r) => r.kind);
    return holderKinds(this.holders).filter((k) => !have.includes(k));
  }
  /** Why this kind cannot be a direct shareholder, or '' */
  holderError(kind) {
    return this.canHold(kind) ? '' : `You chose “${holdersLabel(this.holders)}” in the set-up, so ${kind === 'corporate' ? 'a company' : 'an individual'} cannot be a direct shareholder.`;
  }
  /** Direct shareholders against the set-up answer: [severity, message, rowId?] */
  holderChecks() {
    if (!HOLDER_KINDS[this.holders]) return [];
    const label = holdersLabel(this.holders), direct = this.kids(CID);
    const out = direct.filter((r) => !this.canHold(r.kind)).map((r) => ['err', `${r.name} is ${r.kind === 'corporate' ? 'a company' : 'an individual'}, but you chose “${label}”. Remove this shareholder, or change your set-up answer.`, r.id]);
    const miss = this.missingKinds();
    if (miss.length) out.push(['warn', `You chose “${label}”: add at least ${miss.map((k) => 'one ' + KIND_WORD[k]).join(' and ')} as a direct shareholder.`]);
    return out;
  }
  uboPath(e) { const keep = new Set(), b = this.by(); this.R().filter((r) => r.kind === 'individual' && e[r.id] >= THRESH).forEach((r) => { let c = r; while (c) { keep.add(c.id); c = b[c.parentId]; } }); return keep; }
  isExempt(r) { return r.kind === 'corporate' && (r.d.listed === 'Yes' || r.d.govOwned === 'Yes'); }
  holdSummary(r) { return (r.holdings || []).map((h) => { const c = this.cls(h.classId); return c ? c.type.replace('Other - ', '') + ' ' + fmtN(h.shares) : ''; }).filter(Boolean).join(' · '); }
  pending(r) { return r.kind === 'company' ? 0 : missingFields(r.kind, r.d || {}).length; }
  chain(id) { const b = this.by(), out = []; let c = b[id]; while (c && c.parentId) { out.unshift(c); c = b[c.parentId]; } return out; }
  /** UBO list with effective % and the ownership chain (used by the UBO step) */
  ubos() {
    const e = this.eff();
    return this.R().filter((r) => r.kind === 'individual' && e[r.id] >= THRESH).map((r) => ({
      id: r.id, name: r.name, eff: e[r.id], direct: r.parentId === CID, pending: this.pending(r), d: r.d,
      path: this.chain(r.id).map((x) => ({ name: x.name, share: x.share }))
    }));
  }
  snap() { this.hist.push(JSON.stringify({ rows: this.rows, classes: this.classes })); if (this.hist.length > 30) this.hist.shift(); }
  undo() { if (!this.hist.length) return false; const o = JSON.parse(this.hist.pop()); this.rows = o.rows; this.classes = o.classes; return true; }

  /* readiness checks: [severity, message, rowId?] */
  checks() {
    const out = [], e = this.eff();
    if (!this.classes.length) out.push(['err', 'No share classes defined. Add at least one class to the share capital register.']);
    this.classes.forEach((c) => { const al = this.allocShares(c), iss = num(c.issued); if (al !== iss) out.push(['warn', `Class “${c.type}”: ${fp(iss ? al / iss * 100 : 0)} allocated - ${fmtN(iss - al)} shares unallocated (must be 100%).`]); });
    const holders = this.holderChecks();
    out.push(...holders);
    if (!holders.length && this.classes.length && !this.rows.some((r) => r.parentId === CID)) out.push(['warn', 'No shareholders added yet.']);
    this.R().filter((r) => r.kind === 'corporate' && !this.isExempt(r)).forEach((r) => { const t = this.sumKids(r.id); if (Math.abs(t - 100) > 0.001) out.push(['warn', `${r.name}: ${t ? 'owners total ' + fp(t) + ' - must be 100%' : 'ownership not yet traced to natural persons'}.`, r.id]); });
    this.R().filter((r) => r.kind !== 'company' && this.pending(r)).forEach((r) => out.push(['warn', `${r.name}: ${this.pending(r)} required field(s) pending.`, r.id]));
    const ubos = this.R().filter((r) => r.kind === 'individual' && e[r.id] >= THRESH);
    if (this.R().some((r) => r.kind === 'individual')) out.push(ubos.length ? ['ok', `${ubos.length} UBO(s) at ≥ ${THRESH}%: ${ubos.map((u) => u.name + ' (' + fp(e[u.id]) + ')').join(', ')}.`] : ['info', `No individual reaches ${THRESH}% - declare the controlling person in the UBO step.`]);
    if (!out.some((o) => o[0] === 'err' || o[0] === 'warn') && this.classes.length) out.unshift(['ok', 'Share classes fully allocated and all owner details complete.']);
    return out;
  }
  blocking() { return this.checks().filter((c) => c[0] === 'err' || c[0] === 'warn'); }

  /* mutations - each returns { error } or { ok } */
  saveOwner(dr, ctx) {
    const isAdd = ctx.mode === 'add', selfId = isAdd ? null : ctx.id, parentId = ctx.parentId;
    const name = fullName(dr.kind, dr.d);
    if (!name) return { error: dr.kind === 'individual' ? 'Enter at least the first and last name.' : 'Enter the corporate entity name.' };
    let share = 0, holdings = [];
    if (parentId === CID) {
      if (isAdd && !this.canHold(dr.kind)) return { error: this.holderError(dr.kind) };
      holdings = dr.holdings.filter((h) => h.classId || num(h.shares)).map((h) => ({ classId: h.classId, shares: num(h.shares) }));
      if (!holdings.length) return { error: 'Add at least one class holding (class + number of shares).' };
      const seen = new Set();
      for (const h of holdings) {
        const c = this.cls(h.classId);
        if (!c) return { error: 'Select a share class for every holding row.' };
        if (seen.has(h.classId)) return { error: `Class “${c.type}” appears twice - combine into one row.` };
        seen.add(h.classId);
        if (!(h.shares > 0)) return { error: `Enter the number of ${c.type} shares.` };
        if (h.shares > this.remaining(c, selfId)) return { error: `Only ${fmtN(this.remaining(c, selfId))} ${c.type} shares are available.` };
      }
    } else {
      share = num(dr.share);
      if (!(share > 0 && share <= 100)) return { error: 'Share in the parent entity must be greater than 0 and at most 100%.' };
      const others = this.sumKids(parentId) - (selfId ? num(this.by()[selfId].share) : 0);
      if (others + share > 100.0001) return { error: `Owners of this entity would total ${fp(others + share)}. Only ${fp(100 - others)} is unallocated.` };
    }
    this.snap();
    const row = { kind: dr.kind, name, role: (dr.role || '').trim(), share, holdings, d: clone(dr.d) };
    let id = selfId;
    if (isAdd) { id = 'N' + (++this.uid); this.rows.push(Object.assign({ id, parentId }, row)); }
    else Object.assign(this.rows.find((r) => r.id === selfId), row);
    return { ok: true, id, name, pending: this.pending(this.by()[id]) };
  }
  saveClass(dr, id) {
    const nom = num(dr.nominal), au = num(dr.authorized), is = num(dr.issued);
    if (!dr.type) return { error: 'Select the class of shares.' };
    if (this.classes.some((c) => c.id !== id && c.type === dr.type)) return { error: 'This class already exists.' };
    if (!(nom > 0)) return { error: 'Nominal value must be greater than 0.' };
    if (!(au > 0)) return { error: 'Authorised number of shares must be greater than 0.' };
    if (!(is > 0)) return { error: 'Issued number of shares must be greater than 0.' };
    if (is > au) return { error: 'Issued shares cannot exceed authorised shares.' };
    if (id && is < this.allocShares(this.cls(id))) return { error: `${fmtN(this.allocShares(this.cls(id)))} shares are already held - issued shares cannot be lower.` };
    this.snap();
    const rec = { type: dr.type, nominal: nom, authorized: au, issued: is, currency: dr.currency || LISTS.CURRENCIES[0] };
    if (id) Object.assign(this.cls(id), rec); else this.classes.push(Object.assign({ id: 'K' + (++this.uid) }, rec));
    return { ok: true };
  }
  deleteClassBlocker(id) { const c = this.cls(id), al = this.allocShares(c); return al ? `${c.type} has ${fmtN(al)} shares held - remove those holdings first.` : ''; }
  deleteClass(id) { this.snap(); this.classes = this.classes.filter((c) => c.id !== id); }
  moveInfo(pid, id) {
    const p = this.by()[pid], n = this.by()[id];
    if (pid === CID) { const c = this.classes.find((k) => this.remaining(k, id) > 0) || this.classes[0]; return { classId: c ? c.id : '', shares: c ? this.remaining(c, id) : 0, share: '' }; }
    const un = 100 - this.sumKids(pid);
    return { classId: '', shares: '', share: pid === n.parentId ? n.share : un > 0 ? Math.round(un * 100) / 100 : '', hint: `${p.name} has ${un > 0 ? fp(un) + ' unallocated' : 'no unallocated share'}.` };
  }
  saveMove(id, pid, mv) {
    const n = this.by()[id], oldP = n.parentId;
    if (pid === oldP) return { error: 'Choose a different owner, or use Edit to change the share.' };
    if (pid === CID) {
      if (!this.canHold(n.kind)) return { error: this.holderError(n.kind) };
      const c = this.cls(mv.classId), sh = num(mv.shares);
      if (!c) return { error: 'Select a share class.' };
      if (!(sh > 0)) return { error: 'Enter the number of shares.' };
      if (sh > this.remaining(c, id)) return { error: `Only ${fmtN(this.remaining(c, id))} ${c.type} shares are available.` };
      this.snap(); n.parentId = CID; n.holdings = [{ classId: c.id, shares: sh }]; n.share = 0;
    } else {
      const sh = num(mv.share);
      if (!(sh > 0 && sh <= 100)) return { error: 'Share must be greater than 0 and at most 100%.' };
      if (this.sumKids(pid) + sh > 100.0001) return { error: `Only ${fp(100 - this.sumKids(pid))} of ${this.by()[pid].name} is unallocated.` };
      this.snap(); n.parentId = pid; n.share = sh; n.holdings = [];
    }
    const b = this.by();
    return { ok: true, message: `Moved ${n.name} under ${b[pid].name}.` + (b[oldP] && oldP !== CID ? ` ${b[oldP].name} owners now total ${fp(this.sumKids(oldP))}.` : '') };
  }
  deleteNode(id) { const b = this.by(), name = b[id].name, parentId = b[id].parentId, d = this.desc(id); this.snap(); this.rows = this.rows.filter((r) => !d.has(r.id)); return { name, parentId, removed: d.size - 1 }; }
  setShare(id, v) { this.snap(); this.by()[id].share = Math.max(0, Math.min(100, num(v))); }
  /** Sample rows that fit the set-up answer; the shares of those left out go to the first one kept. */
  sampleRows() {
    const rows = clone(SAMPLE.rows), keep = rows.filter((r) => r.parentId === CID && this.canHold(r.kind)), drop = new Set();
    rows.forEach((r) => { if ((r.parentId === CID && !this.canHold(r.kind)) || drop.has(r.parentId)) drop.add(r.id); });
    rows.filter((r) => drop.has(r.id)).forEach((r) => (r.holdings || []).forEach((h) => {
      const own = keep[0].holdings.find((x) => x.classId === h.classId);
      if (own) own.shares += h.shares; else keep[0].holdings.push({ ...h });
    }));
    return rows.filter((r) => !drop.has(r.id));
  }
  loadSample() { this.snap(); const company = this.rows[0]; this.classes = clone(SAMPLE.classes); this.rows = [company].concat(this.sampleRows()).map((r) => { if (r.kind !== 'company') r.name = fullName(r.kind, r.d); return r; }); this.R(); }
}

/* Pure analysis used by the SR engine (validation, review, generated documents) */
export function analyse(state, companyName, holders) {
  const m = new Model(state, companyName, holders), e = m.eff();
  return {
    model: m, eff: e, ubos: m.ubos(), blocking: m.blocking(), checks: m.checks(),
    classes: m.classes, direct: m.R().filter((r) => r.parentId === CID), owners: m.R().filter((r) => r.kind !== 'company'),
    allocPct: m.classes.length ? m.classes.reduce((a, c) => a + m.allocShares(c), 0) / m.classes.reduce((a, c) => a + num(c.issued), 0) * 100 : 0,
    totalValue: m.totalValue(), hasData: m.classes.length > 0 || m.rows.length > 1
  };
}
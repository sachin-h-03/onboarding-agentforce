import { LightningElement, api } from 'lwc';
import { Model, CID, THRESH, fp, fmtN, LISTS, SCHEMA, optionsOf, shown, missingFields } from 'c/onbOwnershipModel';
import { fire, toast, registerFocusTargets, debounce, lockScroll, unlockScroll } from 'c/onbUtils';
import { readDocument, realRequestId } from 'c/onbAiFiles';

const num = (x) => Number(x) || 0;
const clone = (o) => JSON.parse(JSON.stringify(o));
const cx = (...a) => a.filter(Boolean).join(' ');

/* ------------------------------------------------------------------ */
/* Passport reader (IDP), same flow as the visa services design:       */
/* upload → read → fill → customer checks → add rest.                  */
/* On a real request the passport is read by AI in Salesforce (P4,     */
/* c/onbAiFiles → Onb_Read_Document); elsewhere (sample data, static   */
/* build) the reading is simulated with the demo scenarios below.      */
/* ------------------------------------------------------------------ */
const MOCK_TODAY = '2026-12-07';
const PP_STAGES = ['Uploading', 'Reading', 'Extracting details', 'Checking'];
const PP_FIELDS = [ // form field ← passport line (order = how they appear on the data page)
    { k: 'lastName', label: 'Surname' }, { k: 'firstName', label: 'Given names' }, { k: 'nationality', label: 'Nationality' },
    { k: 'dob', label: 'Date of birth' }, { k: 'passport', label: 'Passport No.' }, { k: 'passportExpiry', label: 'Date of expiry' }
];
const PP_PERSON = { lastName: 'SHARMA', firstName: 'PRIYA', nationality: 'INDIAN', dob: '1988-11-23', passport: 'Z4821937', passportExpiry: '2031-08-14' };
const PP_SCENARIOS = [
    { id: 'clear', label: 'Clear scan', tone: 'positive' },
    { id: 'check', label: 'Hard-to-read name', tone: 'negative' },
    { id: 'expired', label: 'Expired passport', tone: 'negative' },
    { id: 'unreadable', label: 'Unreadable photo', tone: 'negative' }
];
const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const ppDate = (iso) => { const p = String(iso || '').split('-'); return p.length === 3 ? p[2] + ' ' + MON[+p[1] - 1] + ' ' + p[0] : iso; };
const titleCase = (s) => String(s || '').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
const NATIONALITY = {
    INDIAN: 'India', PAKISTANI: 'Pakistan', BANGLADESHI: 'Bangladesh', 'SRI LANKAN': 'Sri Lanka', NEPALESE: 'Nepal', FILIPINO: 'Philippines',
    EMIRATI: 'United Arab Emirates', SAUDI: 'Saudi Arabia', 'SAUDI ARABIAN': 'Saudi Arabia', OMANI: 'Oman', KUWAITI: 'Kuwait', BAHRAINI: 'Bahrain', QATARI: 'Qatar',
    EGYPTIAN: 'Egypt', JORDANIAN: 'Jordan', LEBANESE: 'Lebanon', SYRIAN: 'Syria', IRAQI: 'Iraq', IRANIAN: 'Iran', TURKISH: 'Turkey', MOROCCAN: 'Morocco', TUNISIAN: 'Tunisia', SUDANESE: 'Sudan',
    BRITISH: 'United Kingdom', IRISH: 'Ireland', FRENCH: 'France', GERMAN: 'Germany', ITALIAN: 'Italy', SPANISH: 'Spain', DUTCH: 'Netherlands', RUSSIAN: 'Russia', SWISS: 'Switzerland',
    AMERICAN: 'United States', CANADIAN: 'Canada', AUSTRALIAN: 'Australia', 'NEW ZEALANDER': 'New Zealand', 'SOUTH AFRICAN': 'South Africa', NIGERIAN: 'Nigeria', KENYAN: 'Kenya',
    CHINESE: 'China', TAIWANESE: 'Taiwan', JAPANESE: 'Japan', KOREAN: 'South Korea', SINGAPOREAN: 'Singapore', MALAYSIAN: 'Malaysia', INDONESIAN: 'Indonesia', THAI: 'Thailand'
};
const PP_REAL_LOW = 0.85; // below this confidence a value read by AI is marked "Please check"
const nationalityOf = (raw) => { const k = String(raw || '').toUpperCase().trim(); return NATIONALITY[k] || NATIONALITY[k.replace(/ CITIZEN$/, '')] || titleCase(raw); };
/** Simulated OCR result: { fields: { k: { value (form), raw (printed), low } }, warning } */
function readPassport(scn) {
    const P = { ...PP_PERSON }, low = {};
    if (scn === 'unreadable') return { fields: {}, warning: { kind: 'warning', title: 'We couldn’t read this passport', text: 'The photo is too dark or blurred. Retake it in good light with the whole data page visible, or enter the details yourself.' } };
    if (scn === 'check') { P.lastName = 'SHARNA'; low.lastName = true; low.dob = true; }
    if (scn === 'expired') { P.passport = 'K7654321'; P.passportExpiry = '2024-02-10'; }
    const fields = {};
    PP_FIELDS.forEach((f) => {
        const raw = P[f.k];
        const value = f.k === 'firstName' || f.k === 'lastName' ? titleCase(raw) : f.k === 'nationality' ? NATIONALITY[raw] || titleCase(raw) : raw;
        fields[f.k] = { value, raw: f.k === 'dob' || f.k === 'passportExpiry' ? ppDate(raw) : raw, low: !!low[f.k] };
    });
    const warning = P.passportExpiry < MOCK_TODAY
        ? { kind: 'danger', title: 'This passport expired on ' + ppDate(P.passportExpiry), text: 'Upload the owner’s current, valid passport. An expired passport can’t be accepted.', blocking: true } : null;
    return { fields, warning };
}
function scenarioFromFile(name) {
    const n = String(name || '').toLowerCase();
    if (/expired|old/.test(n)) return 'expired';
    if (/dark|unread/.test(n)) return 'unreadable';
    if (/blur|glare|check/.test(n)) return 'check';
    return 'clear';
}
function mrzLines(f) {
    const pad = (s, n) => (s + '<'.repeat(n)).slice(0, n);
    const v = (k) => String((f[k] && f[k].raw) || '').toUpperCase().replace(/[^A-Z0-9]/g, '<');
    return [pad('P<IND' + v('lastName') + '<<' + v('firstName'), 44), pad(v('passport') + '<0IND' + (f.dob ? '881123' : '') + '2F' + (f.passportExpiry ? '310814' : ''), 44)];
}

/**
 * c-onb-ownership - share capital register + multi-level ownership structure
 * (prototype CMA.Ownership.mount in js/ownership.js; the model is c/onbOwnershipModel).
 *
 * @api state        ownership JSON { classes[], rows[] }
 * @api companyName  name of the proposed company (root of the structure)
 * @api mode         'structure' (Share Capital step) | 'ubo' (read-only chain on the UBO step)
 * @api readOnly
 * @api officers     [{ name, roles, nationality, passport, email }] - pre-fill owners
 * fires onbaction: ownership { state } after every change
 */
export default class OnbOwnership extends LightningElement {
    @api companyName = '';
    @api mode = 'structure';
    @api readOnly = false;
    @api officers = [];

    model = new Model(null, 'Proposed company');
    rev = 0;
    ui = { view: 'chart', sel: CID, collapsed: {}, uboOnly: false, zoom: 1, fit: true, capOpen: true, drag: null, full: false };
    owner = null;   // owner form state
    cls = null;     // share class form state
    move = null;    // relink form state
    confirm = null; // delete confirmations
    _lastJson = '';
    _initMode = false;

    @api
    get state() { return this.model.toJSON(); }
    set state(v) {
        const json = JSON.stringify(v || null);
        if (json === this._lastJson) return; // our own change coming back - keep undo history
        this._lastJson = json;
        this.model = new Model(v ? clone(v) : null, this.companyName || 'Proposed company');
        if (!this.model.by()[this.ui.sel]) this.ui = { ...this.ui, sel: CID };
        this.rev++;
    }

    connectedCallback() {
        if (!this._initMode) { this._initMode = true; this.ui = { ...this.ui, uboOnly: this.uboMode }; }
        if (this.companyName && this.model.rows[0]) this.model.rows[0].name = this.companyName;
        this._onKey = (ev) => { if (ev.key === 'Escape' && this.ui.full && !this.anyModal) this.setFull(false); };
        this._onResize = debounce(() => { if (this.ui.view === 'chart' && this.ui.fit) this.applyZoom(); }, 150);
        document.addEventListener('keydown', this._onKey);
        window.addEventListener('resize', this._onResize);
    }
    disconnectedCallback() {
        document.removeEventListener('keydown', this._onKey);
        window.removeEventListener('resize', this._onResize);
        unlockScroll(this);
        if (this._hosts) this._hosts.forEach((h) => { try { h.classList.remove('own-full-host'); } catch (e) { /* ignore */ } });
    }
    renderedCallback() {
        registerFocusTargets(this.template);
        if (this.ui.view === 'chart') this.applyZoom();
    }

    get uboMode() { return this.mode === 'ubo'; }
    get showSummary() { return !this.uboMode; }
    get editable() { return !this.ro; }
    get ro() { return !!this.readOnly || this.uboMode; }
    get anyModal() { return !!(this.owner || this.cls || this.move || this.confirm); }

    /* ---------------- commit ---------------- */
    commit(msg, kind) {
        const st = this.model.toJSON();
        this._lastJson = JSON.stringify(st);
        this.rev++;
        fire(this, 'ownership', { state: st });
        if (msg) toast(this, msg, '', kind || 'success');
    }

    /* ================================================================ */
    /* View-models                                                       */
    /* ================================================================ */
    get vm() {
        void this.rev;
        const m = this.model, e = m.eff(), path = m.uboPath(e);
        return { e, path, by: m.by() };
    }
    pop(title, text) { return { title, text }; }

    get stats() {
        void this.rev;
        const m = this.model, ubos = m.ubos(), owners = m.rows.length - 1, direct = m.kids(CID).length;
        const iss = m.classes.reduce((a, c) => a + num(c.issued), 0), al = m.classes.reduce((a, c) => a + m.allocShares(c), 0);
        const pct = iss ? (al / iss) * 100 : 0, cur = m.classes[0] ? m.classes[0].currency.split(' - ')[0] : 'AED';
        return [
            { key: 'cap', cls: 'own-stat', label: 'Issued capital', value: cur + ' ' + fmtN(m.totalValue()), sub: m.classes.length + ' share class' + (m.classes.length === 1 ? '' : 'es'),
                help: 'Issued shares × nominal value, summed across all share classes. Direct shareholders’ percentages are derived from the value they hold.' },
            { key: 'al', cls: 'own-stat ' + (pct === 100 && iss ? 'is-ok' : 'is-warn'), label: 'Allocated', value: fp(pct), sub: fmtN(al) + ' of ' + fmtN(iss) + ' shares',
                help: 'Every share class must be 100% allocated to direct shareholders before the application can be submitted.' },
            { key: 'ow', cls: 'own-stat', label: 'Owners', value: String(owners), sub: direct + ' direct · ' + (owners - direct) + ' indirect',
                help: 'Direct shareholders hold shares in the company. Indirect owners hold a percentage of a corporate shareholder.' },
            { key: 'ubo', cls: 'own-stat ' + (ubos.length ? 'is-ok' : ''), label: 'UBOs', value: String(ubos.length), sub: 'at ≥ ' + THRESH + '% effective',
                help: 'An Ultimate Beneficial Owner is a natural person who ultimately owns ' + THRESH + '% or more of the company, directly or through intermediate entities. Effective ownership = product of percentages along the chain.' }
        ];
    }

    get capital() {
        void this.rev;
        const m = this.model, has = m.classes.length > 0;
        const allOk = has && m.classes.every((c) => m.allocShares(c) === num(c.issued));
        return {
            has, open: this.ui.capOpen, toggleIcon: this.ui.capOpen ? 'chevron-down' : 'chevron-right', toggleLabel: (this.ui.capOpen ? 'Collapse' : 'Expand') + ' share capital register', expanded: String(this.ui.capOpen),
            badgeCls: has ? 'badge ' + (allOk ? 'badge--success' : 'badge--warning') : 'badge badge--danger',
            badge: has ? (allOk ? 'All classes 100% allocated' : 'Allocation incomplete') : 'Start here - add a share class',
            mixedCurrency: new Set(m.classes.map((c) => c.currency)).size > 1,
            cards: m.classes.map((c) => {
                const al = m.allocShares(c), iss = num(c.issued), pct = iss ? (al / iss) * 100 : 0, ok = al === iss;
                const holders = m.kids(CID).map((r) => ({ r, h: (r.holdings || []).find((h) => h.classId === c.id) })).filter((x) => x.h);
                return {
                    id: c.id, type: c.type, currency: c.currency, nominal: fmtN(c.nominal), authorized: fmtN(c.authorized), issued: fmtN(iss), value: fmtN(iss * num(c.nominal)),
                    progCls: 'progress' + (ok ? ' progress--success' : ''), barStyle: 'width:' + Math.min(100, pct) + '%;' + (ok ? '' : 'background:var(--warning-accent)'),
                    badgeCls: 'badge ' + (ok ? 'badge--success' : 'badge--warning'), badge: fp(pct) + ' allocated', unallocated: ok ? '' : fmtN(iss - al) + ' unallocated',
                    holders: holders.map((x) => ({ key: x.r.id, name: x.r.name, value: fmtN(x.h.shares) + ' · ' + fp((num(x.h.shares) / iss) * 100) })), hasHolders: holders.length > 0,
                    editLabel: 'Edit class ' + c.type, delLabel: 'Delete class ' + c.type
                };
            })
        };
    }

    get isChart() { return this.ui.view === 'chart'; }
    get chartPressed() { return String(this.ui.view === 'chart'); }
    get tablePressed() { return String(this.ui.view === 'table'); }
    get zoomLabel() { return Math.round(this.ui.zoom * 100) + '%'; }
    get canUndo() { void this.rev; return this.model.hist.length > 0; }
    get undoDisabled() { return !this.canUndo; }
    get showSampleBtn() { void this.rev; return !this.ro && this.model.rows.length <= 1; }
    get uboOnly() { return this.ui.uboOnly; }
    get structureTitle() { return this.uboMode ? 'Ownership chain' : 'Ownership structure'; }
    get structureSub() {
        return this.uboMode ? 'UBO paths are highlighted. Switch views or turn the highlight off to see the full structure.'
            : this.ro ? 'Select an owner to see details.' : 'Drag a card or row onto a company to relink it · select to see details · percentages recalculate instantly';
    }
    get full() { return this.ui.full; }
    get flushCls() { return 'own-card own-card--flush' + (this.ui.full ? ' is-full' : ''); }
    get flushRole() { return this.ui.full ? 'dialog' : null; }
    get flushModal() { return this.ui.full ? 'true' : null; }
    get hostCls() { return 'own own-host' + (this.ui.drag ? ' is-dragging' : ''); }

    tags(n) {
        const m = this.model, out = [];
        if (n.kind !== 'individual' && !m.isExempt(n) && Math.abs(m.sumKids(n.id) - 100) > 0.001) out.push({ key: 'o', cls: 'own-tag warn', text: 'owners ' + fp(m.sumKids(n.id)) });
        if (m.isExempt(n)) out.push({ key: 'x', cls: 'own-tag ex', text: 'exempt' });
        const p = m.pending(n);
        if (p) out.push({ key: 'p', cls: 'own-tag warn', text: p + ' pending' });
        return out;
    }
    acts(n) {
        if (this.ro) return null;
        const out = [{ act: 'edit', icon: 'edit', label: 'Edit ' + n.name }];
        if (n.kind !== 'individual') out.push({ act: 'add', icon: 'plus', label: 'Add owner to ' + n.name });
        if (n.kind !== 'company') out.push({ act: 'move', icon: 'repeat', label: 'Relink ' + n.name }, { act: 'del', icon: 'trash', label: 'Delete ' + n.name });
        return out;
    }
    dropState(id) {
        if (!this.ui.drag) return '';
        const ok = this.validDrop || new Set(), cur = this.model.by()[this.ui.drag].parentId;
        if (id === this.ui.drag) return 'dragging';
        return ok.has(id) && id !== cur ? 'can-drop' : 'no-drop';
    }

    get tree() {
        const { e, path, by } = this.vm, m = this.model;
        const node = (n, idx, count, isRoot) => {
            const kids = m.kids(n.id), isUbo = n.kind === 'individual' && e[n.id] >= THRESH, drop = this.dropState(n.id);
            return {
                id: n.id, tnCls: cx('own-tn', isRoot && 'root', count === 1 && 'only', idx === 0 && 'first', idx === count - 1 && 'last'),
                cls: cx('own-node', n.kind, isUbo && 'ubo', this.ui.sel === n.id && 'sel', this.ui.uboOnly && !path.has(n.id) && 'dim', drop),
                canDrop: drop === 'can-drop', draggable: String(!this.ro && n.kind !== 'company'),
                aria: n.name + ', ' + n.kind + (n.kind !== 'company' ? ', ' + fp(n.share) : ''),
                isCompany: n.kind === 'company', pct: fp(n.share), name: n.name,
                role: n.role || (n.kind === 'corporate' ? 'Corporate' : n.kind === 'individual' ? 'Individual' : ''),
                hs: n.parentId === CID ? m.holdSummary(n) : '', eff: n.kind !== 'company' ? e[n.id].toFixed(1) + '%' : '',
                isUbo, tags: this.tags(n), acts: this.acts(n), hasKids: kids.length > 0,
                kids: kids.map((k, i) => node(by[k.id], i, kids.length, false))
            };
        };
        return node(by[CID], 0, 1, true);
    }

    get tableRows() {
        const { e, path, by } = this.vm, m = this.model, flat = [];
        const walk = (id, lvl) => { flat.push({ n: by[id], lvl, kids: m.kids(id).length }); m.kids(id).forEach((k) => walk(k.id, lvl + 1)); };
        walk(CID, 0);
        return flat.filter((x) => {
            if (this.ui.uboOnly && !path.has(x.n.id)) return false;
            let p = by[x.n.parentId];
            while (p) { if (this.ui.collapsed[p.id]) return false; p = by[p.parentId]; }
            return true;
        }).map((x) => {
            const n = x.n, isUbo = n.kind === 'individual' && e[n.id] >= THRESH, col = !!this.ui.collapsed[n.id], drop = this.dropState(n.id);
            const hs = n.parentId === CID ? m.holdSummary(n) : '';
            return {
                id: n.id, cls: cx('own-row', isUbo && 'ubo', this.ui.sel === n.id && 'sel', 'lvl-' + Math.min(x.lvl, 4), drop), level: String(x.lvl + 1),
                expanded: x.kids ? String(!col) : null, draggable: String(!this.ro && n.kind !== 'company'), canDrop: drop === 'can-drop',
                nameStyle: 'padding-inline-start:' + x.lvl * 24 + 'px', hasKids: x.kids > 0, toggleIcon: col ? 'chevron-right' : 'chevron-down', toggleLabel: (col ? 'Expand ' : 'Collapse ') + n.name,
                indent: x.lvl > 0, dotCls: 'own-dot ' + n.kind, name: n.name, sub: (n.role || '') + (hs ? ' · ' + hs : ''), tags: this.tags(n),
                kindCls: 'own-kind-badge ' + n.kind, kindLabel: n.kind === 'individual' ? 'Individual' : n.kind === 'corporate' ? 'Corporate' : 'Company',
                notCompany: n.kind !== 'company', share: fp(n.share), barStyle: 'width:' + Math.min(100, n.share) + '%', eff: n.kind !== 'company' ? fp(e[n.id]) : '',
                isUbo, acts: this.acts(n)
            };
        });
    }

    get panel() {
        const { e, by } = this.vm, m = this.model, n = by[this.ui.sel];
        if (!n) return { none: true };
        const p = n.parentId ? by[n.parentId] : null, kv = [];
        const add = (l, v, cls) => { if (v) kv.push({ key: l, label: l, value: v, cls: cls || '' }); };
        add('Owned by', p && p.name);
        let shareInput = false;
        if (n.kind !== 'company') {
            if (n.parentId === CID) { add('Holdings', m.holdSummary(n) || '—'); add('Share in company', fp(n.share)); }
            else if (this.ro) add('Share in parent', fp(n.share));
            else shareInput = true;
        }
        const tail = [];
        const addT = (l, v, cls) => { if (v) tail.push({ key: l, label: l, value: v, cls: cls || '' }); };
        if (n.kind !== 'company') addT('Effective ownership', e[n.id].toFixed(2) + '%');
        if (n.kind === 'individual') { addT('Nationality', n.d.nationality || ''); addT('PEP', n.d.pep || ''); addT('UBO status', e[n.id] >= THRESH ? 'UBO' : 'Below ' + THRESH + '%', e[n.id] >= THRESH ? 'text-success' : ''); }
        if (n.kind === 'corporate') { addT('Registered in', n.d.regCountry || ''); addT('Licence no.', n.d.tradeLicense || ''); addT('Representative', n.d.repName || ''); }
        const pc = m.pending(n), out = { none: false, id: n.id, name: n.name, kv, tail, shareInput, share: num(n.share),
            kindText: n.kind === 'company' ? 'Free zone company' : n.kind === 'corporate' ? 'Corporate shareholder / owner' : 'Individual shareholder / owner',
            showPending: n.kind !== 'company', pendingCls: 'alert ' + (pc ? 'alert--warning' : 'alert--success'), pendingIcon: pc ? 'alert-triangle' : 'check-circle',
            pendingText: pc ? pc + ' required field(s) pending' : 'All required details complete',
            showOwners: n.kind !== 'individual', canEdit: !this.ro, canAdd: !this.ro && n.kind !== 'individual', canMove: !this.ro && n.kind !== 'company' };
        if (n.kind !== 'individual') {
            const t = m.sumKids(n.id), ok = Math.abs(t - 100) < 0.001, ex = m.isExempt(n);
            out.ownersCls = 'alert ' + (ex || ok ? 'alert--success' : t ? 'alert--warning' : 'alert--danger');
            out.ownersIcon = ok || ex ? 'check-circle' : 'pie';
            out.ownersText = ex ? 'Exempt from look-through (listed / government owned)' : ok ? 'Owners total 100%' : t ? 'Owners total ' + fp(t) + ' - ' + fp(100 - t) + ' unallocated' : n.kind === 'company' ? 'No shareholders yet' : 'No owners declared yet';
        }
        return out;
    }

    get checks() {
        void this.rev;
        const items = this.model.checks();
        return items.map((c, i) => ({
            key: 'k' + i, cls: 'own-check is-' + c[0], badgeCls: 'badge ' + { ok: 'badge--success', err: 'badge--danger', warn: 'badge--warning', info: 'badge--info' }[c[0]],
            badge: { ok: 'OK', err: 'Blocker', warn: 'To do', info: 'Note' }[c[0]], text: c[1], id: c[2], open: !!(c[2] && !this.ro)
        }));
    }
    get hasChecks() { return this.checks.length > 0; }
    get thresh() { return THRESH; }
    get emptyStart() { return !this.ro; }

    /* ================================================================ */
    /* Zoom & full screen                                                */
    /* ================================================================ */
    applyZoom() {
        const canvas = this.template.querySelector('[data-canvas]'), wrap = this.template.querySelector('[data-wrap]'), sizer = this.template.querySelector('[data-sizer]');
        if (!canvas || !wrap) return;
        const w = canvas.offsetWidth, h = canvas.offsetHeight;
        // fit to width, but never shrink below a readable size - scroll instead
        if (this.ui.fit && w) this.ui.zoom = Math.max(this.ui.full ? 0.6 : 0.7, Math.min(this.ui.full ? 1.25 : 1, Math.round(((wrap.clientWidth - 24) / w) * 100) / 100));
        canvas.style.transform = 'scale(' + this.ui.zoom + ')';
        sizer.style.width = Math.ceil(w * this.ui.zoom) + 'px';
        sizer.style.height = Math.ceil(h * this.ui.zoom) + 'px';
        const lbl = this.template.querySelector('[data-zoom-label]');
        if (lbl) lbl.textContent = this.zoomLabel;
    }
    setFull(on) {
        this.ui = { ...this.ui, full: on, fit: true };
        if (on) lockScroll(this); else unlockScroll(this);
        this.markHosts(on);
    }
    /* Ancestors with an animation, transform, filter or contain become the containing block for
       position:fixed and trap the full-screen panel inside the page column (prototype: own-full-host).
       Neutralise them while full screen is open - walking up across component (shadow) boundaries. */
    markHosts(on) {
        try {
            let n = this.template.querySelector('.own');
            const seen = [];
            while (n && n !== document.body && n !== document.documentElement) {
                if (n.classList) { n.classList.toggle('own-full-host', on); seen.push(n); }
                const root = n.getRootNode ? n.getRootNode() : null;
                n = n.parentElement || (root && root.host) || null;
            }
            this._hosts = on ? seen : null;
        } catch (e) { /* ancestors not reachable - the panel still opens inside the page */ }
    }
    handleZoom(e) {
        const s = num(e.currentTarget.dataset.zoom);
        this.ui.fit = false;
        this.ui.zoom = Math.round(Math.max(0.3, Math.min(1.5, s ? this.ui.zoom + s : 1)) * 100) / 100;
        this.applyZoom();
    }
    handleFit() { this.ui.fit = true; this.applyZoom(); }
    handleWheel(e) {
        if (!(e.ctrlKey || e.metaKey)) return;
        e.preventDefault();
        this.ui.fit = false;
        this.ui.zoom = Math.round(Math.max(0.3, Math.min(1.5, this.ui.zoom + (e.deltaY < 0 ? 0.1 : -0.1))) * 100) / 100;
        this.applyZoom();
    }
    openFull() { this.setFull(true); }
    closeFull() { this.setFull(false); }

    /* ================================================================ */
    /* Toolbar / structure events                                        */
    /* ================================================================ */
    setView(e) { this.ui = { ...this.ui, view: e.currentTarget.dataset.view, fit: true }; }
    toggleUboOnly(e) { this.ui = { ...this.ui, uboOnly: e.target.checked }; }
    toggleCap() { this.ui = { ...this.ui, capOpen: !this.ui.capOpen }; }
    expandAll() { this.ui = { ...this.ui, collapsed: {} }; }
    collapseAll() {
        const c = {};
        this.model.rows.filter((r) => r.parentId && this.model.kids(r.id).length).forEach((r) => { c[r.id] = true; });
        this.ui = { ...this.ui, collapsed: c };
    }
    toggleRow(e) {
        e.stopPropagation();
        const id = e.currentTarget.dataset.id, c = { ...this.ui.collapsed };
        if (c[id]) delete c[id]; else c[id] = true;
        this.ui = { ...this.ui, collapsed: c };
    }
    undo() { if (this.model.undo()) { if (!this.model.by()[this.ui.sel]) this.ui = { ...this.ui, sel: CID }; this.commit('Undone', 'info'); } }
    loadSample() { this.model.loadSample(); this.ui = { ...this.ui, sel: CID, collapsed: {} }; this.commit('Sample structure loaded - 2 share classes, 3 direct shareholders and nested owners'); }
    selectRow(e) { this.ui = { ...this.ui, sel: e.currentTarget.dataset.id }; }
    rowAct(e) { e.stopPropagation(); this.runAction(e.currentTarget.dataset.act, e.currentTarget.dataset.id); }
    panelAct(e) { this.runAction(e.currentTarget.dataset.act, e.currentTarget.dataset.id); }
    checkOpen(e) { this.runAction('edit', e.currentTarget.dataset.id); }
    handleShareInput(e) {
        const id = e.target.dataset.id, r = this.model.by()[id];
        if (num(e.target.value) !== num(r.share)) { this.model.setShare(id, e.target.value); this.commit('Share updated - effective ownership recalculated', 'info'); }
    }

    /** Events from chart nodes (c-onb-ownership-node) */
    handleNodeEvent(e) {
        const d = e.detail || {};
        if (!d.act || d.act.indexOf('own-') !== 0) return;
        e.stopPropagation();
        if (d.act === 'own-select') this.ui = { ...this.ui, sel: d.id };
        else if (d.act === 'own-act') this.runAction(d.button, d.id);
        else if (d.act === 'own-drag') this.startDrag(d.id);
        else if (d.act === 'own-dragend') this.endDrag();
        else if (d.act === 'own-drop') this.dropOn(d.id);
    }

    /* ---------------- drag & drop relink ---------------- */
    startDrag(id) {
        if (this.ro) return;
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        setTimeout(() => {
            this.validDrop = new Set(this.model.validParents(id).map((r) => r.id));
            this.ui = { ...this.ui, drag: id };
        }, 0);
    }
    endDrag() { this.validDrop = null; this.ui = { ...this.ui, drag: null }; }
    dropOn(target) {
        const id = this.ui.drag;
        this.endDrag();
        if (!id) return;
        if (target === CID && !this.model.classes.length) { toast(this, 'Add a share class first', '', 'info'); return; }
        this.openMove(id, target);
    }
    rowDragStart(e) {
        const id = e.currentTarget.dataset.id;
        if (e.currentTarget.getAttribute('draggable') !== 'true') return;
        try { e.dataTransfer.setData('text/plain', id); e.dataTransfer.effectAllowed = 'move'; } catch (err) { /* ignore */ }
        this.startDrag(id);
    }
    rowDragOver(e) {
        const id = e.currentTarget.dataset.id;
        if (this.dropState(id) !== 'can-drop') return;
        e.preventDefault();
        e.currentTarget.classList.add('drop-ok');
    }
    rowDragLeave(e) { e.currentTarget.classList.remove('drop-ok'); }
    rowDrop(e) {
        const id = e.currentTarget.dataset.id;
        if (this.dropState(id) !== 'can-drop') return;
        e.preventDefault();
        this.dropOn(id);
    }

    /* ================================================================ */
    /* Actions: add / edit / relink / delete                             */
    /* ================================================================ */
    runAction(act, id) {
        if (this.ro) return;
        this.ui = { ...this.ui, sel: id };
        const m = this.model, n = m.by()[id];
        if (act === 'add') {
            if (id === CID && !m.classes.length) { toast(this, 'Add a share class first', 'Shareholders hold shares in classes.', 'info'); this.ui = { ...this.ui, capOpen: true }; return; }
            this.owner = { mode: 'add', parentId: id, showReq: false, error: '', draft: { kind: 'individual', role: '', share: '', holdings: id === CID ? [{ classId: (m.classes.find((c) => m.remaining(c) > 0) || {}).id || '', shares: '' }] : [], d: {}, idp: { phase: 'idle' } } };
        } else if (act === 'edit') {
            if (n.kind === 'company') { toast(this, 'The company name comes from Company Information', 'Edit the proposed name on that step.', 'info'); return; }
            this.owner = { mode: 'edit', id, parentId: n.parentId, showReq: true, error: '', draft: { kind: n.kind, role: n.role, share: n.share, holdings: clone(n.holdings || []), d: clone(n.d || {}), idp: n.d && n.d.passportDoc ? { phase: 'done', file: n.d.passportDoc, fields: {}, src: {}, saved: true } : { phase: 'idle' } } };
        } else if (act === 'del') {
            const d = [...m.desc(id)].filter((x) => x !== id).map((x) => m.by()[x].name);
            this.confirm = { kind: 'node', id, title: 'Delete ' + n.name + '?', label: 'Delete',
                message: (d.length ? 'This also removes ' + d.length + ' linked owner(s): ' + d.join(', ') + '. ' : '') + (n.parentId === CID ? 'Their shares become unallocated. ' : 'The parent’s owner total will change. ') + 'You can undo afterwards.' };
        } else if (act === 'move') this.openMove(id);
    }

    /* ---------------- owner form ---------------- */
    get ownerTitle() { const o = this.owner; return !o ? '' : o.mode === 'add' ? 'Add owner of ' + this.model.by()[o.parentId].name : 'Edit ' + this.model.by()[o.id].name; }
    get ownerActions() { return [{ key: 'cancel', label: 'Cancel', close: true }, { key: 'save', label: this.owner && this.owner.mode === 'add' ? 'Add owner' : 'Save changes', variant: 'primary' }]; }
    get ownerVm() {
        const o = this.owner;
        if (!o) return null;
        const m = this.model, dr = o.draft, isAdd = o.mode === 'add', selfId = isAdd ? null : o.id, miss = missingFields(dr.kind, dr.d).length;
        const officers = (this.officers || []).filter((x) => x.name);
        const vm = {
            error: o.error, isAdd, kindIndividual: String(dr.kind === 'individual'), kindCorporate: String(dr.kind === 'corporate'),
            kindCls: 'own-kind-badge ' + dr.kind, kindLabel: dr.kind === 'individual' ? 'Individual' : 'Corporate',
            showPick: isAdd && dr.kind === 'individual' && officers.length > 0, officers: officers.map((x, i) => ({ key: 'o' + i, value: String(i), label: x.name })),
            role: dr.role || '', pendingCls: 'badge ' + (miss || this.ppToCheck(dr) ? 'badge--warning' : 'badge--success'),
            pendingText: [this.ppToCheck(dr) ? this.ppToCheck(dr) + ' to check' : '', miss ? miss + ' to add' : ''].filter(Boolean).join(' · ') || 'All required fields complete',
            holdTitle: o.parentId === CID ? 'Shareholding' : 'Ownership', isDirect: o.parentId === CID, isIndirect: o.parentId !== CID, noClasses: o.parentId === CID && !m.classes.length,
            isCorporate: dr.kind === 'corporate', exempt: dr.d.listed === 'Yes' || dr.d.govOwned === 'Yes'
        };
        if (o.parentId !== CID) {
            const par = m.by()[o.parentId], others = m.sumKids(o.parentId) - (selfId ? num(m.by()[selfId].share) : 0), free = Math.max(0, 100 - others);
            const effP = m.eff()[o.parentId];
            Object.assign(vm, { parentName: par.name, share: dr.share, free: String(free), freeLabel: 'Use remaining ' + fp(free), freeDisabled: !free, parentFull: !free,
                calc: fp((effP * num(dr.share)) / 100), calcSub: '(' + fp(effP) + ' × ' + fp(num(dr.share)) + ')' });
        } else {
            const tv = m.totalValue();
            vm.holdings = dr.holdings.map((h, i) => {
                const c = m.cls(h.classId), rem = c ? m.remaining(c, selfId) : 0;
                return { key: 'h' + i, index: String(i), shares: h.shares,
                    classes: m.classes.map((k) => ({ key: k.id, value: k.id, selected: k.id === h.classId, label: k.type + ' (' + fmtN(m.remaining(k, selfId)) + ' available)' })),
                    calc: c && num(h.shares) ? fp((num(h.shares) / num(c.issued)) * 100) + ' of class · value ' + fmtN(num(h.shares) * num(c.nominal)) : '—',
                    showMax: !!(c && rem > 0), maxLabel: 'All ' + fmtN(rem) };
            });
            const hv = dr.holdings.reduce((a, h) => { const c = m.cls(h.classId); return a + (c ? num(h.shares) * num(c.nominal) : 0); }, 0);
            vm.valueHeld = 'Value held ' + fmtN(hv) + ' of ' + fmtN(tv) + ' → ';
            vm.valuePct = fp(tv ? (hv / tv) * 100 : 0) + ' of the company';
        }
        vm.idp = dr.kind === 'individual' ? this.ppVm(dr) : null;
        const src = (dr.idp && dr.idp.src) || {};
        vm.sections = SCHEMA[dr.kind].map((sec) => ({
            key: sec.title, title: sec.title,
            fields: sec.fields.filter((f) => shown(f, dr.d)).map((f) => {
                const v = dr.d[f.k] == null ? '' : dr.d[f.k], bad = o.showReq && f.req && !String(v).trim();
                const st = src[f.k], fromDoc = !!st, todo = !st && f.req && !String(v).trim() && dr.idp && dr.idp.phase === 'done' && !dr.idp.saved;
                return { key: f.k, k: f.k, id: 'own-f-' + f.k, label: f.l, req: !!f.req, isYesNo: f.t === 'yesno', isSelect: f.t === 'select', type: f.t || 'text', value: v,
                    wrapCls: cx('field', f.full && 'span-2', bad && 'has-error', st && 'pp-f is-' + st, todo && 'pp-f is-todo'), bad,
                    fromDoc, todo, needsCheck: st === 'check',
                    srcLabel: st === 'edited' ? 'Edited by you' : 'From passport', srcCls: 'pp-src' + (st === 'edited' ? ' is-you' : ''),
                    stateText: { filled: 'Filled from passport', check: 'Please check', confirmed: 'Confirmed', edited: 'You changed this' }[st] || '',
                    stateCls: 'pp-pill ' + ({ filled: 'tone-info', check: 'tone-warning', confirmed: 'tone-success', edited: 'tone-success' }[st] || ''),
                    yn: LISTS.YN.map((x) => ({ key: x, value: x, pressed: String(v === x) })),
                    options: f.t === 'select' ? optionsOf(f).map((x) => ({ key: x, value: x, selected: x === v })) : [] };
            })
        }));
        return vm;
    }
    ownerClick(e) {
        const t = e.target.closest('button, [data-pp-pick]');
        if (!t) return;
        const o = this.owner, dr = o.draft, ds = t.dataset;
        if (ds.kind) { dr.kind = ds.kind; dr.d = {}; dr.idp = { phase: 'idle' }; }
        else if (ds.ppScenario) { this.ppStart(dr, ds.ppScenario, { name: 'passport_' + ds.ppScenario + '.jpg', size: 1.4 }); }
        else if (ds.ppPick !== undefined) { const inp = this.template.querySelector('input[data-pp-file]'); if (inp) inp.click(); return; }
        else if (ds.ppManual !== undefined) { dr.idp = { phase: 'manual' }; }
        else if (ds.ppUpload !== undefined) { dr.idp = { phase: 'idle' }; }
        else if (ds.ppRemove !== undefined) { this.ppClear(dr); delete dr.d.passportDocId; dr.idp = { phase: 'idle' }; }
        else if (ds.ppView !== undefined) { dr.idp.view = !dr.idp.view; }
        else if (ds.ppHl) { dr.idp.view = true; dr.idp.hl = ds.ppHl; }
        else if (ds.ppConfirm) { dr.idp.src[ds.ppConfirm] = 'confirmed'; }
        else if (ds.ppConfirmAll !== undefined) { Object.keys(dr.idp.src).forEach((k) => { if (dr.idp.src[k] === 'check' || dr.idp.src[k] === 'filled') dr.idp.src[k] = 'confirmed'; }); }
        else if (ds.yn) { dr.d[ds.yn] = ds.v; }
        else if (ds.holdAdd !== undefined) { dr.holdings.push({ classId: '', shares: '' }); }
        else if (ds.holdRm !== undefined) { dr.holdings.splice(+ds.holdRm, 1); }
        else if (ds.holdMax !== undefined) { const h = dr.holdings[+ds.holdMax], c = this.model.cls(h.classId); h.shares = this.model.remaining(c, o.mode === 'add' ? null : o.id); }
        else if (ds.fillShare !== undefined) { dr.share = Math.round(num(ds.fillShare) * 100) / 100; }
        else return;
        this.owner = { ...o };
    }
    ownerInput(e) {
        const t = e.target, o = this.owner, dr = o.draft, ds = t.dataset;
        if (ds.ppFile !== undefined) { const file = t.files && t.files[0]; t.value = ''; if (!file) return; this.ppFromFile(dr, file); }
        else if (ds.k) {
            dr.d[ds.k] = t.value;
            const r = dr.idp && dr.idp.fields && dr.idp.fields[ds.k];
            if (r && dr.idp.src[ds.k]) dr.idp.src[ds.k] = t.value === r.value ? (r.low ? 'check' : 'filled') : 'edited';
        }
        else if (ds.role !== undefined) dr.role = t.value;
        else if (ds.share !== undefined) dr.share = t.value;
        else if (ds.holdShares !== undefined) dr.holdings[+ds.holdShares].shares = t.value;
        else if (ds.holdClass !== undefined) dr.holdings[+ds.holdClass].classId = t.value;
        else if (ds.pick !== undefined) {
            const off = (this.officers || []).filter((x) => x.name)[+t.value];
            if (!off) return;
            const parts = off.name.split(' ');
            Object.assign(dr.d, { firstName: parts.slice(0, -1).join(' ') || parts[0], lastName: parts.length > 1 ? parts[parts.length - 1] : '', nationality: off.nationality, passport: off.passport, email: off.email });
            dr.role = dr.role || (off.roles || []).filter((x) => x !== 'Shareholder')[0] || '';
            toast(this, 'Details copied from ' + off.name);
        } else return;
        this.owner = { ...o };
    }
    saveOwner() {
        const o = this.owner, dr = o.draft, idp = dr.idp || {};
        if (idp.phase === 'reading') { this.owner = { ...o, error: 'Wait a moment - we are still reading the passport.' }; return; }
        if (idp.phase === 'done' && idp.warning && idp.warning.blocking) { this.owner = { ...o, error: 'This passport has expired. Upload a valid passport before saving.' }; return; }
        if (this.ppToCheck(dr)) { this.owner = { ...o, showReq: true, error: 'Check the details marked “Please check” - confirm them or correct them.' }; return; }
        if (dr.kind === 'individual') { if (idp.phase === 'done' && idp.file) dr.d.passportDoc = idp.file; else if (idp.phase !== 'done') delete dr.d.passportDoc; }
        const res = this.model.saveOwner(o.draft, o);
        if (res.error) { this.owner = { ...o, error: res.error }; return; }
        const collapsed = { ...this.ui.collapsed };
        if (o.mode === 'add') delete collapsed[o.parentId];
        this.owner = null;
        this.ui = { ...this.ui, sel: res.id, collapsed };
        this.commit((o.mode === 'add' ? 'Added ' : 'Saved ') + res.name + (res.pending ? ' - ' + res.pending + ' required field(s) still pending' : ''));
    }

    /* ---------------- passport reader ---------------- */
    ppToCheck(dr) { const s = (dr.idp && dr.idp.src) || {}; return Object.keys(s).filter((k) => s[k] === 'check').length; }
    ppClear(dr) { const idp = dr.idp || {}; Object.keys(idp.src || {}).forEach((k) => { if (idp.src[k] !== 'edited') delete dr.d[k]; }); }
    ppDrop(e) { e.preventDefault(); const o = this.owner; if (!o) return; o.draft.idp.over = false; const f = e.dataTransfer && e.dataTransfer.files[0]; if (f) this.ppFromFile(o.draft, f); else this.owner = { ...o }; }
    ppOver(e) { e.preventDefault(); const o = this.owner; if (o && !o.draft.idp.over) { o.draft.idp.over = true; this.owner = { ...o }; } }
    ppLeave() { const o = this.owner; if (o && o.draft.idp.over) { o.draft.idp.over = false; this.owner = { ...o }; } }
    ppFromFile(dr, file) {
        const okType = /\.(pdf|jpe?g|png)$/i.test(file.name), mb = file.size / 1048576;
        if (!okType || mb > 10) { dr.idp = { phase: 'idle', reject: !okType ? file.name + ' is not a PDF, JPG or PNG file.' : file.name + ' is larger than 10 MB.' }; this.owner = { ...this.owner }; return; }
        if (realRequestId()) { this.ppReadReal(dr, file, mb); return; }
        this.ppStart(dr, scenarioFromFile(file.name), { name: file.name, size: mb });
    }
    /** Real request: the passport is kept on the application and read by AI; the stage track runs until the result is in. */
    ppReadReal(dr, file, mb) {
        this.ppClear(dr);
        delete dr.d.passportDocId;
        const expected = [dr.d.firstName, dr.d.lastName].filter(Boolean).join(' ');
        let photo = '';
        try { if (/^image\//.test(file.type)) photo = URL.createObjectURL(file); } catch (e) { photo = ''; }
        const idp = { phase: 'reading', stage: 0, file: file.name, size: (Math.round(mb * 10) / 10 || 0.1) + ' MB', scenario: 'real', real: true, photo, src: {}, fields: {} };
        dr.idp = idp;
        this.owner = { ...this.owner };
        const alive = () => this.owner && this.owner.draft.idp === idp && idp.phase === 'reading';
        const tick = () => {
            if (!alive()) return;
            if (idp.stage < PP_STAGES.length - 2) { idp.stage++; this.owner = { ...this.owner }; }
            // eslint-disable-next-line @lwc/lwc/no-async-operation
            setTimeout(tick, 1400);
        };
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        setTimeout(tick, 900);
        readDocument('passport', file, expected)
            .then((res) => { if (alive()) this.ppApplyReal(dr, idp, res); })
            .catch((err) => {
                if (!alive()) return;
                if (err && err.offline) { this.ppStart(dr, scenarioFromFile(file.name), { name: file.name, size: mb }); return; }
                this.ppApplyReal(dr, idp, { error: (err && err.body && err.body.message) || (err && err.message) || 'The passport could not be read.' });
            });
    }
    ppApplyReal(dr, idp, res) {
        const fields = {}, src = {}, got = res.fields || {};
        PP_FIELDS.forEach((f) => {
            const r = got[f.k];
            if (!r || !r.value) return;
            const raw = String(r.value).trim();
            const value = f.k === 'firstName' || f.k === 'lastName' ? titleCase(raw) : f.k === 'nationality' ? nationalityOf(raw) : raw;
            const low = Number(r.confidence) < PP_REAL_LOW;
            fields[f.k] = { value, raw: f.k === 'dob' || f.k === 'passportExpiry' ? ppDate(raw) : raw, low };
            dr.d[f.k] = value;
            src[f.k] = low ? 'check' : 'filled';
        });
        let warning = null;
        const checks = res.checks || [];
        const block = checks.find((c) => c.blocking);
        if (res.error) {
            warning = { kind: 'warning', title: 'We couldn’t read this passport automatically', text: 'Enter the details yourself, or upload a sharper photo of the data page. (' + res.error + ')' };
        } else if (block) {
            warning = { kind: 'danger', title: block.code === 'EXPIRED' ? 'This passport has expired' : 'This doesn’t look like a passport', text: block.text, blocking: true };
        } else {
            const warn = checks.filter((c) => c.severity === 'warning');
            if (warn.length) warning = { kind: 'warning', title: warn[0].code === 'NAME_MISMATCH' ? 'Check the name' : 'Check this passport', text: warn.map((c) => c.text).join(' ') };
        }
        if (res.documentId && !res.error) dr.d.passportDocId = res.documentId;
        Object.assign(idp, { phase: 'done', stage: PP_STAGES.length, fields, warning, src, docId: res.documentId || '',
            issues: (res.issues || []).slice(0, 3), view: !!warning || Object.values(src).includes('check') });
        this.owner = { ...this.owner };
        const n = Object.keys(src).length;
        if (n) toast(this, n + ' details read from the passport', 'Check them against the passport, then add the remaining details.', 'info');
    }
    ppStart(dr, scn, file) {
        this.ppClear(dr);
        delete dr.d.passportDocId;
        dr.idp = { phase: 'reading', stage: 0, file: file.name, size: (Math.round(file.size * 10) / 10 || 0.1) + ' MB', scenario: scn, src: {}, fields: {} };
        this.owner = { ...this.owner };
        const tick = () => {
            const o = this.owner;
            if (!o || o.draft.idp !== dr.idp || dr.idp.phase !== 'reading') return; // closed or replaced meanwhile
            dr.idp.stage++;
            if (dr.idp.stage >= PP_STAGES.length) this.ppApply(dr);
            // eslint-disable-next-line @lwc/lwc/no-async-operation
            else setTimeout(tick, 550);
            this.owner = { ...o };
        };
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        setTimeout(tick, 550);
    }
    ppApply(dr) {
        const r = readPassport(dr.idp.scenario), src = {};
        Object.keys(r.fields).forEach((k) => { dr.d[k] = r.fields[k].value; src[k] = r.fields[k].low ? 'check' : 'filled'; });
        Object.assign(dr.idp, { phase: 'done', fields: r.fields, warning: r.warning, src, view: !!r.warning || Object.values(src).includes('check') });
        const n = Object.keys(src).length;
        if (n) toast(this, n + ' details filled from the passport', 'Check them, then add the remaining details.', 'info');
    }
    ppVm(dr) {
        const idp = dr.idp || { phase: 'idle' }, src = idp.src || {}, f = idp.fields || {};
        const filled = Object.keys(src).length, check = this.ppToCheck(dr), toConfirm = Object.keys(src).filter((k) => src[k] === 'filled' || src[k] === 'check').length;
        const add = missingFields('individual', dr.d).length;
        const vm = {
            idle: idp.phase === 'idle', manual: idp.phase === 'manual', reading: idp.phase === 'reading', done: idp.phase === 'done',
            dropCls: cx('pp-drop', idp.over && 'is-over'), reject: idp.reject || '', file: idp.file, size: idp.size,
            scenarios: PP_SCENARIOS.map((s) => ({ key: s.id, id: s.id, label: s.label, cls: 'pp-chip is-' + s.tone })),
            track: PP_STAGES.map((t, i) => ({ key: 'st' + i, label: t, cls: i < idp.stage ? 'is-done' : i === idp.stage ? 'is-now' : '' })),
            warning: idp.warning ? { ...idp.warning, cls: 'alert alert--' + idp.warning.kind + ' pp-warn' } : null,
            saved: !!idp.saved, view: !!idp.view, viewLabel: idp.view ? 'Hide passport' : 'View passport',
            real: !!idp.real, photo: idp.photo || '', showDemo: !realRequestId(), issues: (idp.issues || []).map((t, i) => ({ key: 'i' + i, text: t })),
            sheetTitle: idp.real ? 'PASSPORT · AS READ' : 'PASSPORT · REPUBLIC OF INDIA',
            cardCls: cx('pp-card', idp.warning && idp.warning.blocking ? 'is-bad' : check ? 'is-check' : 'is-ok')
        };
        if (vm.done && !idp.saved) {
            const parts = [];
            if (filled) parts.push(filled + ' filled');
            if (check) parts.push(check + ' to check');
            if (add) parts.push(add + ' to add yourself');
            vm.headline = filled ? 'Passport read' : 'Passport uploaded';
            vm.summary = parts.join(' · ');
            vm.showConfirmAll = toConfirm > 0 && !(idp.warning && idp.warning.blocking);
            vm.confirmAllLabel = 'Looks right - confirm ' + toConfirm + ' detail' + (toConfirm > 1 ? 's' : '');
            vm.nextStep = add ? 'Then add the ' + add + ' detail' + (add > 1 ? 's' : '') + ' a passport doesn’t show (marked “Add this”).' : '';
        } else if (vm.done) { vm.headline = 'Passport on file'; vm.summary = 'Details were read from this passport when the owner was added.'; }
        vm.sheet = PP_FIELDS.map((x) => {
            const r = f[x.k];
            return { key: x.k, label: x.label, value: r ? r.raw : '—', cls: cx('pp-sheet__v', !r && 'is-missing', r && r.low && 'is-low', idp.hl === x.k && 'is-hl') };
        });
        vm.mrz = Object.keys(f).length && !idp.real ? mrzLines(f).map((l, i) => ({ key: 'm' + i, text: l })) : [];
        vm.hasIssues = vm.issues.length > 0;
        vm.sheetCls = cx('pp-sheet', idp.scenario === 'unreadable' && 'is-blurry');
        return vm;
    }

    /* ---------------- share class form ---------------- */
    openClassAdd() { this.openClass(null); }
    openClassEdit(e) { this.openClass(e.currentTarget.dataset.id); }
    openClass(id) {
        const c = id ? this.model.cls(id) : null;
        this.cls = { id, error: '', draft: c ? clone(c) : { type: '', nominal: '', authorized: '', issued: '', currency: LISTS.CURRENCIES[0] } };
    }
    get clsVm() {
        const s = this.cls;
        if (!s) return null;
        const dr = s.draft, used = new Set(this.model.classes.filter((k) => k.id !== s.id).map((k) => k.type));
        return {
            title: (s.id ? 'Edit' : 'Add') + ' share class', error: s.error,
            actions: [{ key: 'cancel', label: 'Cancel', close: true }, { key: 'save', label: s.id ? 'Save class' : 'Add class', variant: 'primary' }],
            types: LISTS.CLASS_TYPES.filter((t) => !used.has(t)).map((t) => ({ key: t, value: t, selected: t === dr.type })),
            currencies: LISTS.CURRENCIES.map((t) => ({ key: t, value: t, selected: t === dr.currency })),
            nominal: dr.nominal, authorized: dr.authorized, issued: dr.issued,
            value: fmtN(num(dr.issued) * num(dr.nominal)), exceeds: num(dr.issued) > num(dr.authorized) && num(dr.authorized) > 0
        };
    }
    clsInput(e) { const k = e.target.dataset.c; if (!k) return; this.cls.draft[k] = e.target.value; this.cls = { ...this.cls }; }
    saveClass() {
        const s = this.cls, res = this.model.saveClass(s.draft, s.id);
        if (res.error) { this.cls = { ...s, error: res.error }; return; }
        this.cls = null;
        this.commit((s.id ? 'Saved class ' : 'Added class ') + s.draft.type, 'success');
        if (!s.id) toast(this, 'Allocate 100% of ' + s.draft.type + ' shares', 'Add shareholders to the company to hold these shares.', 'info');
    }
    deleteClass(e) {
        const id = e.currentTarget.dataset.id, bl = this.model.deleteClassBlocker(id);
        if (bl) { toast(this, 'Class can’t be deleted', bl, 'error'); return; }
        this.confirm = { kind: 'class', id, title: 'Delete class ' + this.model.cls(id).type + '?', label: 'Delete class', message: 'This class has no holders. You can undo afterwards.' };
    }

    /* ---------------- relink ---------------- */
    openMove(id, target) {
        const n = this.model.by()[id];
        const first = this.model.validParents(id).filter((p) => p.id !== n.parentId)[0];
        const pid = target || (first ? first.id : n.parentId);
        this.move = { id, pid, error: '', mv: this.model.moveInfo(pid, id) };
    }
    get moveVm() {
        const s = this.move;
        if (!s) return null;
        const m = this.model, n = m.by()[s.id];
        return {
            title: 'Relink ' + n.name, error: s.error, current: m.by()[n.parentId].name,
            actions: [{ key: 'cancel', label: 'Cancel', close: true }, { key: 'save', label: 'Relink', variant: 'primary' }],
            parents: m.validParents(s.id).map((o) => ({ key: o.id, value: o.id, selected: o.id === s.pid, label: o.name + (o.id === n.parentId ? ' (current)' : '') })),
            toCompany: s.pid === CID,
            classes: m.classes.map((c) => ({ key: c.id, value: c.id, selected: c.id === s.mv.classId, label: c.type + ' (' + fmtN(m.remaining(c, s.id)) + ' available)' })),
            shares: s.mv.shares, share: s.mv.share, hint: s.mv.hint || ''
        };
    }
    moveParent(e) { this.move = { ...this.move, pid: e.target.value, mv: this.model.moveInfo(e.target.value, this.move.id) }; }
    moveInput(e) { const k = e.target.dataset.mv; if (!k) return; this.move.mv[k] = e.target.value; }
    saveMove() {
        const s = this.move, res = this.model.saveMove(s.id, s.pid, s.mv);
        if (res.error) { this.move = { ...s, error: res.error }; return; }
        const collapsed = { ...this.ui.collapsed };
        delete collapsed[s.pid];
        this.move = null;
        this.ui = { ...this.ui, sel: s.id, collapsed };
        this.commit(res.message);
    }

    /* ---------------- confirmations ---------------- */
    get confirmActions() { return [{ key: 'cancel', label: 'Cancel', close: true }, { key: 'ok', label: this.confirm ? this.confirm.label : 'OK', variant: 'primary' }]; }
    doConfirm() {
        const c = this.confirm;
        this.confirm = null;
        if (c.kind === 'node') { const res = this.model.deleteNode(c.id); this.ui = { ...this.ui, sel: res.parentId }; this.commit('Deleted ' + res.name + (res.removed ? ' and ' + res.removed + ' linked owner(s)' : '')); }
        else { this.model.deleteClass(c.id); this.commit('Class deleted', 'info'); }
    }
    closeModals() { this.owner = null; this.cls = null; this.move = null; this.confirm = null; }
    stop(e) { e.stopPropagation(); }
}
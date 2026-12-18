import { LightningElement, api } from 'lwc';

/**
 * c-guided-tour - plug-and-play in-app guidance.
 *
 * Drop it into any LWC and pass the content in. It does not import anything from the
 * host application: no static resources, no other components, no Apex.
 *
 * ─── Usage ──────────────────────────────────────────────────────────────────────────
 *   <c-guided-tour steps={tourSteps} tour-title="Company Registration"
 *                  storage-key="myapp.tour.v1" auto-start
 *                  open={tourOpen} target-resolver={resolveTarget}
 *                  ontourclose={handleTourClose}></c-guided-tour>
 *
 *   Place it at the top level of the parent's template (not inside an element that is
 *   transformed or animated) so the fixed overlay covers the viewport.
 *
 * ─── Step shape ─────────────────────────────────────────────────────────────────────
 *   { id: 'stepper',                        // optional, returned in events
 *     title: 'Your application at a glance',
 *     body: 'Plain text - never HTML.',      // optional
 *     bullets: ['…', '…'],                   // optional
 *     target: '[data-guide="stepper"]'       // CSS selector in the parent's template, or
 *           | { key: 'help' }                //   anything the parent's targetResolver understands
 *           | HTMLElement | () => HTMLElement //   or the element itself / a function returning it
 *           | undefined,                     // no target → centred card (welcome / summary)
 *     placement: 'auto' | 'top' | 'bottom' | 'left' | 'right' }  // default 'auto'
 *
 * ─── How targets are found (first hit wins) ─────────────────────────────────────────
 *   1. targetResolver(step) supplied by the parent (e.g. ask a child for its element)
 *   2. step.target as an element, or a function returning one
 *   3. step.target as a selector inside `root` (default: the parent's template)
 *   A missing or invisible target never breaks the tour: the step is shown centred.
 *
 * ─── Launcher ───────────────────────────────────────────────────────────────────────
 *   show-launcher → a floating “?” button (label on hover) that replays the tour at any time.
 *   It pulses until the tour has been seen. Position: --gt-launcher-bottom, --gt-launcher-right.
 *
 * ─── Events (not bubbling - listen on the element) ──────────────────────────────────
 *   tourstart {tourTitle}            tourstep {index, id}
 *   tourclose {reason: 'completed' | 'skipped' | 'dismissed' | 'closed', index, id, completed}
 *
 * ─── Methods ────────────────────────────────────────────────────────────────────────
 *   start(index?) · next() · back() · close() · reset() (forget "seen") · hasSeen()
 *
 * ─── Theming (CSS custom properties, inherited from the parent) ─────────────────────
 *   --gt-accent, --gt-accent-ink, --gt-surface, --gt-text, --gt-muted, --gt-scrim,
 *   --gt-radius, --gt-font
 */
const DEFAULT_LABELS = {
    next: 'Next', back: 'Back', done: 'Done', skip: 'Skip tour', close: 'Close tour',
    stepOf: 'Step {n} of {total}', announce: '{title}. Step {n} of {total}.', launcher: 'Take a guided tour'
};
const GAP = 14;          // distance between target and popover
const EDGE = 12;         // minimum distance from the viewport edge
const SHEET_BP = 600;    // below this width the popover is a bottom sheet
const MAX_RESOLVE_TRIES = 8;

const fmt = (s, vars) => Object.keys(vars).reduce((out, k) => out.split('{' + k + '}').join(vars[k]), s || '');
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const px = (n) => Math.round(n) + 'px';

export default class GuidedTour extends LightningElement {
    /* ---------------- configuration ---------------- */
    @api tourTitle = '';
    /** localStorage key: when set, the tour remembers that it was completed or dismissed */
    @api storageKey = '';
    /** start by itself once (when not seen yet) after the parent has rendered */
    @api autoStart = false;
    @api startIndex = 0;
    @api spotlightPadding = 8;
    /** clicking the dimmed page closes the tour (default: it does nothing) */
    @api dismissOnBackdrop = false;
    @api zIndex = 9000;
    /** floating button to (re)start the tour */
    @api showLauncher = false;
    /** optional search root for selector targets (Element, ShadowRoot or Document) */
    @api root;
    /** optional (step, index) => HTMLElement | null */
    @api targetResolver;

    @api
    get steps() { return this._steps; }
    set steps(v) {
        this._steps = Array.isArray(v) ? v : [];
        if (this.isOpen) {
            if (!this._steps.length) this.finish('closed', false);
            else this.go(Math.min(this.index, this._steps.length - 1));
        }
    }

    @api
    get labels() { return this._labels; }
    set labels(v) { this._labels = Object.assign({}, DEFAULT_LABELS, v || {}); }

    /** controlled open: true starts the tour, false closes it (reason 'closed') */
    @api
    get open() { return this.isOpen; }
    set open(v) {
        if (v && !this.isOpen) this.start();
        else if (!v && this.isOpen) this.finish('closed', false);
    }

    /* ---------------- state ---------------- */
    _steps = [];
    _labels = Object.assign({}, DEFAULT_LABELS);
    isOpen = false;
    index = 0;
    layout = null;          // computed position; null while measuring
    liveText = '';
    _target = null;
    _needsPlace = false;
    _tries = 0;
    _focusPrimary = false;
    _returnFocus = null;
    seen = false;
    _onViewport = () => this.schedulePlace();   // a field: `open` may be set before connectedCallback

    connectedCallback() {
        this.seen = this.hasSeen();
        if (this.autoStart && !this.isOpen && !this.hasSeen()) {
            // let the parent finish rendering the elements the tour points at
            // eslint-disable-next-line @lwc/lwc/no-async-operation
            this._autoTimer = setTimeout(() => { if (this._steps.length && !this.isOpen) this.start(); }, 700);
        }
    }
    disconnectedCallback() {
        clearTimeout(this._autoTimer);
        clearTimeout(this._retryTimer);
        clearTimeout(this._settleTimer);
        this.unlisten();
    }
    renderedCallback() {
        if (!this.isOpen || !this._needsPlace) return;
        this._needsPlace = false;
        this.locateAndPlace();
    }

    /* ================================================================ */
    /* Public API                                                        */
    /* ================================================================ */
    @api start(i) {
        if (!this._steps.length) return;
        if (!this.isOpen) {
            this._returnFocus = this.activeElement();
            this.isOpen = true;
            this.listen();
            this.dispatchEvent(new CustomEvent('tourstart', { detail: { tourTitle: this.tourTitle } }));
        }
        this.go(clamp(Number(i != null ? i : this.startIndex) || 0, 0, this._steps.length - 1));
    }
    @api next() {
        if (!this.isOpen) return;
        if (this.index >= this._steps.length - 1) this.finish('completed', true);
        else this.go(this.index + 1);
    }
    @api back() { if (this.isOpen && this.index > 0) this.go(this.index - 1); }
    @api close() { if (this.isOpen) this.finish('dismissed', false); }
    @api reset() { this.store(null); this.seen = false; }
    @api hasSeen() { return !!this.store(); }

    /* ================================================================ */
    /* Step changes                                                      */
    /* ================================================================ */
    go(i) {
        this.index = i;
        this._target = null;
        this._tries = 0;
        this.layout = null;          // hide the popover until it is measured and placed
        this._needsPlace = true;
        this._focusPrimary = true;
        const st = this.current;
        this.liveText = fmt(this._labels.announce, { title: st.title || '', n: i + 1, total: this._steps.length });
        this.dispatchEvent(new CustomEvent('tourstep', { detail: { index: i, id: st.id || null } }));
    }
    finish(reason, completed) {
        const st = this.current;
        this.isOpen = false;
        this.layout = null;
        this._target = null;
        clearTimeout(this._retryTimer);
        clearTimeout(this._settleTimer);
        this.unlisten();
        if (reason !== 'closed') this.store('seen');
        this.seen = this.hasSeen();
        this.dispatchEvent(new CustomEvent('tourclose', { detail: { reason, index: this.index, id: (st && st.id) || null, completed: !!completed } }));
        const back = this._returnFocus;
        this._returnFocus = null;
        if (back && back.isConnected && typeof back.focus === 'function') {
            try { back.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
        }
    }

    /* ================================================================ */
    /* Targets                                                           */
    /* ================================================================ */
    resolveTarget(step) {
        if (!step || step.target == null) return null;
        if (typeof this.targetResolver === 'function') {
            try { const el = this.targetResolver(step, this.index); if (el) return el; } catch (e) { /* fall through */ }
        }
        const t = step.target;
        if (typeof t === 'function') { try { return t() || null; } catch (e) { return null; } }
        if (typeof t === 'object' && typeof t.getBoundingClientRect === 'function') return t;
        if (typeof t !== 'string') return null;
        const root = this.searchRoot();
        let list = [];
        try { list = Array.prototype.slice.call(root.querySelectorAll(t)); } catch (e) { return null; }
        return list.filter((el) => this.isVisible(el))[0] || null;   // first visible match (e.g. desktop vs mobile copy)
    }
    searchRoot() {
        if (this.root && typeof this.root.querySelectorAll === 'function') return this.root;
        try {
            const r = this.template.host.getRootNode();   // the embedding component's template
            if (r && typeof r.querySelectorAll === 'function') return r;
        } catch (e) { /* ignore */ }
        return document;
    }
    isVisible(el) {
        if (!el || !el.isConnected) return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
    }

    locateAndPlace() {
        const st = this.current;
        const wanted = st && st.target != null;
        const el = wanted ? this.resolveTarget(st) : null;
        if (wanted && !el && this._tries < MAX_RESOLVE_TRIES) {
            // the parent may still be rendering (e.g. after a view change) - try again shortly
            this._tries++;
            this.place();       // show it centred meanwhile
            // eslint-disable-next-line @lwc/lwc/no-async-operation
            this._retryTimer = setTimeout(() => { if (this.isOpen) this.locateAndPlace(); }, 150);
            return;
        }
        this._target = el;
        const scrolled = el ? this.bringIntoView(el) : false;
        this.place();
        if (scrolled) {
            // reposition once the smooth scroll has settled
            // eslint-disable-next-line @lwc/lwc/no-async-operation
            this._settleTimer = setTimeout(() => this.place(), this.reducedMotion() ? 30 : 420);
        }
    }
    bringIntoView(el) {
        const r = el.getBoundingClientRect(), vh = window.innerHeight;
        const topRoom = 96;     // keep clear of sticky headers
        if (r.top >= topRoom && r.bottom <= vh - EDGE) return false;
        const offset = r.height < vh * 0.6 ? Math.max(topRoom, (vh - r.height) / 2) : topRoom;
        try {
            window.scrollTo({ top: window.pageYOffset + r.top - offset, behavior: this.reducedMotion() ? 'auto' : 'smooth' });
            return true;
        } catch (e) {
            try { el.scrollIntoView({ block: 'center' }); } catch (e2) { /* ignore */ }
            return true;
        }
    }

    /* ================================================================ */
    /* Layout                                                            */
    /* ================================================================ */
    schedulePlace() {
        if (!this.isOpen || this._raf) return;
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        this._raf = requestAnimationFrame(() => { this._raf = null; this.place(); });
    }
    place() {
        const pop = this.refs && this.refs.pop;
        if (!this.isOpen || !pop) return;
        const vw = window.innerWidth, vh = window.innerHeight;
        const el = this._target && this._target.isConnected ? this._target : null;
        let r = el ? el.getBoundingClientRect() : null;
        if (r && (r.width === 0 || r.height === 0)) r = null;
        const pad = Number(this.spotlightPadding) || 0;
        const spot = r ? {
            top: Math.max(r.top - pad, 4), left: Math.max(r.left - pad, 4),
            right: Math.min(r.right + pad, vw - 4), bottom: Math.min(r.bottom + pad, vh - 4)
        } : null;
        const pw = pop.offsetWidth, ph = pop.offsetHeight;
        let next;

        if (vw < SHEET_BP) {
            next = { mode: 'sheet', spot };
        } else if (!spot || spot.bottom < 0 || spot.top > vh) {
            next = { mode: 'center', spot: null };
        } else {
            const fits = {
                bottom: spot.bottom + GAP + ph <= vh - EDGE,
                top: spot.top - GAP - ph >= EDGE,
                right: spot.right + GAP + pw <= vw - EDGE,
                left: spot.left - GAP - pw >= EDGE
            };
            const pref = (this.current.placement || 'auto').toLowerCase();
            const order = (pref !== 'auto' && fits[pref] !== undefined ? [pref] : []).concat(['bottom', 'top', 'right', 'left']);
            const side = order.filter((p) => fits[p])[0] || 'inside';
            const cx = (spot.left + spot.right) / 2, cy = (spot.top + spot.bottom) / 2;
            let top, left, arrow = null;
            if (side === 'bottom' || side === 'top') {
                left = clamp(cx - pw / 2, EDGE, vw - pw - EDGE);
                top = side === 'bottom' ? spot.bottom + GAP : spot.top - GAP - ph;
                arrow = clamp(cx - left, 20, pw - 20);
            } else if (side === 'right' || side === 'left') {
                top = clamp(cy - ph / 2, EDGE, vh - ph - EDGE);
                left = side === 'right' ? spot.right + GAP : spot.left - GAP - pw;
                arrow = clamp(cy - top, 20, ph - 20);
            } else {
                // target larger than the room around it: float the card inside it, top-right corner
                top = clamp(spot.top + GAP, EDGE, vh - ph - EDGE);
                left = clamp(spot.right - pw - GAP, EDGE, vw - pw - EDGE);
            }
            next = { mode: 'anchored', side, spot, top, left, arrow };
        }
        const key = JSON.stringify(next);
        if (key !== this._layoutKey) { this._layoutKey = key; this.layout = next; }
        if (this._focusPrimary) {
            this._focusPrimary = false;
            const btn = this.refs.primary;
            if (btn) { try { btn.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }
        }
    }

    /* ================================================================ */
    /* Listeners and helpers                                             */
    /* ================================================================ */
    listen() {
        if (this._listening) return;
        this._listening = true;
        window.addEventListener('resize', this._onViewport, { passive: true });
        window.addEventListener('scroll', this._onViewport, { passive: true, capture: true });
    }
    unlisten() {
        if (!this._listening) return;
        this._listening = false;
        window.removeEventListener('resize', this._onViewport, { passive: true });
        window.removeEventListener('scroll', this._onViewport, { passive: true, capture: true });
        if (this._raf) { cancelAnimationFrame(this._raf); this._raf = null; }
    }
    store(value) {
        if (!this.storageKey) return null;
        try {
            if (value === undefined) return window.localStorage.getItem(this.storageKey);
            if (value === null) window.localStorage.removeItem(this.storageKey);
            else window.localStorage.setItem(this.storageKey, value);
        } catch (e) { /* storage blocked - the tour simply is not remembered */ }
        return null;
    }
    reducedMotion() {
        try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; }
    }
    activeElement() {
        let a = document.activeElement;
        while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement;
        return a;
    }

    /* ================================================================ */
    /* Template getters                                                  */
    /* ================================================================ */
    get current() { return this._steps[this.index] || {}; }
    get total() { return this._steps.length; }
    get isFirst() { return this.index === 0; }
    get isLast() { return this.index >= this._steps.length - 1; }
    get l() { return this._labels; }
    get eyebrow() { return (this.tourTitle ? this.tourTitle + ' · ' : '') + fmt(this._labels.stepOf, { n: this.index + 1, total: this.total }); }
    get primaryLabel() { return this.isLast ? this._labels.done : this._labels.next; }
    get bullets() { return (this.current.bullets || []).map((text, i) => ({ key: 'b' + i, text })); }
    get hasBullets() { return this.bullets.length > 0; }
    get dots() {
        return this._steps.map((s, i) => ({ key: 'd' + i, cls: 'gt-dot' + (i === this.index ? ' is-on' : i < this.index ? ' is-done' : '') }));
    }
    get rootStyle() { return 'z-index:' + (Number(this.zIndex) || 9000); }
    get mode() { return this.layout ? this.layout.mode : 'measuring'; }
    get hasSpot() { return !!(this.layout && this.layout.spot); }
    get spotStyle() {
        const s = this.layout && this.layout.spot;
        return s ? 'top:' + px(s.top) + ';left:' + px(s.left) + ';width:' + px(s.right - s.left) + ';height:' + px(s.bottom - s.top) : '';
    }
    get popCls() { return 'gt-pop gt-pop--' + this.mode + (this.layout && this.layout.side ? ' gt-pop--' + this.layout.side : ''); }
    get popStyle() {
        const L = this.layout;
        if (!L) return 'visibility:hidden';
        if (L.mode === 'anchored') return 'top:' + px(L.top) + ';left:' + px(L.left);
        return '';
    }
    get showArrow() { return !!(this.layout && this.layout.mode === 'anchored' && this.layout.arrow != null); }
    get arrowStyle() {
        const L = this.layout;
        if (!this.showArrow) return '';
        return L.side === 'top' || L.side === 'bottom' ? 'left:' + px(L.arrow) : 'top:' + px(L.arrow);
    }

    get launcherVisible() { return !!this.showLauncher && !this.isOpen && this._steps.length > 0; }
    get launcherCls() { return 'gt-launcher' + (this.seen ? '' : ' is-new'); }

    /* ================================================================ */
    /* Handlers                                                          */
    /* ================================================================ */
    handleLaunch() { this.start(0); }
    handleNext() { this.next(); }
    handleBack() { this.back(); }
    handleSkip() { this.finish(this.isLast ? 'completed' : 'skipped', this.isLast); }
    handleBackdrop() { if (this.dismissOnBackdrop) this.finish('dismissed', false); }
    handleKey(e) {
        switch (e.key) {
            case 'Escape': e.preventDefault(); e.stopPropagation(); this.finish('dismissed', false); break;
            case 'ArrowRight': if (!this.isTyping(e)) { e.preventDefault(); this.next(); } break;
            case 'ArrowLeft': if (!this.isTyping(e)) { e.preventDefault(); this.back(); } break;
            case 'Tab': this.trapFocus(e); break;
            default:
        }
    }
    isTyping(e) { const t = e.target; return !!(t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)); }
    trapFocus(e) {
        const items = Array.prototype.slice.call(this.template.querySelectorAll('.gt-pop button'));
        if (!items.length) return;
        const first = items[0], last = items[items.length - 1], active = this.template.activeElement;
        if (e.shiftKey && (active === first || !items.includes(active))) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && (active === last || !items.includes(active))) { e.preventDefault(); first.focus(); }
    }
}

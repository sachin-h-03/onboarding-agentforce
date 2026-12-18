import { LightningElement, api } from 'lwc';
import { lockScroll, unlockScroll } from 'c/onbUtils';

/* Ancestors with a transform, filter, animation or contain become the containing block for
   position:fixed and their stacking context caps z-index - the dialog then opens inside the page
   column, under the sticky header. While any dialog is open, neutralise them (walking up across
   component boundaries). Counted, so stacked dialogs don't undo each other. */
const hostCount = new Map();
function unmarkHosts(list) {
    (list || []).forEach((n) => {
        const c = (hostCount.get(n) || 0) - 1;
        if (c > 0) hostCount.set(n, c);
        else { hostCount.delete(n); try { n.classList.remove('modal-host'); } catch (e) { /* ignore */ } }
    });
}
function markHosts(start, on) {
    const seen = [];
    try {
        let n = start;
        while (n && n !== document.body && n !== document.documentElement) {
            if (n.classList) {
                const c = (hostCount.get(n) || 0) + (on ? 1 : -1);
                if (c > 0) { hostCount.set(n, c); n.classList.add('modal-host'); } else { hostCount.delete(n); n.classList.remove('modal-host'); }
                seen.push(n);
            }
            const root = n.getRootNode ? n.getRootNode() : null;
            n = n.parentElement || (root && root.host) || null;
        }
    } catch (e) { /* ancestors not reachable - the dialog still opens */ }
    return seen;
}

/**
 * c-onb-modal - dialog shell (prototype CMA.modal.open).
 * @api title, subtitle, size ('sm' | 'lg' | 'side' (narrow panel, right) | 'drawer' (wide panel, right - 60% of the screen) | '')
 * @api actions  [{ key, label, variant: 'primary'|'secondary'|'ghost', icon, disabled, loading, close: true }]
 * @api persistent  true → clicking the backdrop does not close
 * fires: close, modalaction { key }
 */
export default class OnbModal extends LightningElement {
    @api title = '';
    @api subtitle = '';
    @api size = '';
    @api actions;
    @api persistent = false;

    _focused = false;
    _prevFocus = null;

    get backdropClass() { return 'modal-backdrop' + (this.size === 'side' || this.size === 'drawer' ? ' modal-backdrop--side' : ''); }
    get modalClass() { return 'modal' + (this.size ? ' modal--' + this.size : ''); }
    get actionList() {
        return (this.actions || [{ key: 'close', label: 'Close', variant: 'secondary', close: true }]).map((a) => ({
            ...a,
            cls: 'btn btn-' + (a.variant || 'secondary') + (a.loading ? ' is-loading' : ''),
            busy: a.loading ? 'true' : 'false'
        }));
    }
    get hasActions() { return this.actionList.length > 0; }

    connectedCallback() {
        this._prevFocus = document.activeElement;
        lockScroll(this);
    }
    disconnectedCallback() {
        // by now the dialog is detached - unmark the exact ancestors marked on open
        unmarkHosts(this._hosts);
        this._hosts = null;
        this._marked = null;
        unlockScroll(this);
        try { if (this._prevFocus && this._prevFocus.focus) this._prevFocus.focus(); } catch (e) { /* ignore */ }
    }
    renderedCallback() {
        if (!this._marked) {
            const bd = this.template.querySelector('.modal-backdrop'), root = bd && bd.getRootNode ? bd.getRootNode() : null;
            this._marked = (root && root.host) || (bd && bd.parentElement) || null; // c-onb-modal itself, then every ancestor
            if (this._marked) this._hosts = markHosts(this._marked, true);
        }
        if (this._focused) return;
        this._focused = true;
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        setTimeout(() => {
            // first control in reading order (not the first text box further down), without scrolling the body
            const first = Array.from(this.querySelectorAll('button:not([disabled]), input:not([type=hidden]):not([type=file]):not([disabled]), select:not([disabled]), textarea:not([disabled])'))
                .find((n) => n.offsetParent !== null) || this.template.querySelector('.modal__footer button');
            if (first) { try { first.focus({ preventScroll: true }); } catch (e) { first.focus(); } }
        }, 30);
    }

    handleClose() { this.dispatchEvent(new CustomEvent('close')); }
    handleBackdrop(e) { if (e.target === e.currentTarget && !this.persistent) this.handleClose(); }
    handleAction(e) {
        const key = e.currentTarget.dataset.key;
        const a = (this.actions || []).find((x) => x.key === key);
        if (!a || a.close) { this.handleClose(); return; }
        this.dispatchEvent(new CustomEvent('modalaction', { detail: { key } }));
    }
    handleKey(e) {
        if (e.key === 'Escape') { e.stopPropagation(); this.handleClose(); return; }
        if (e.key !== 'Tab') return;
        // focus trap across the dialog's own controls and its slotted body
        const own = Array.from(this.template.querySelectorAll('button:not([disabled])'));
        const slotted = Array.from(this.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'));
        const list = [own[0]].concat(slotted, own.slice(1)).filter((n) => n && n.offsetParent !== null);
        if (!list.length) return;
        const active = this.template.activeElement || document.activeElement;
        const firstEl = list[0], lastEl = list[list.length - 1];
        if (e.shiftKey && (active === firstEl)) { e.preventDefault(); lastEl.focus(); }
        else if (!e.shiftKey && (active === lastEl)) { e.preventDefault(); firstEl.focus(); }
    }
}
import { LightningElement, api } from 'lwc';

/**
 * c-onb-pop - rich tooltip (prototype: any element with data-pop / .pop-trigger, js/app.js).
 * Shows after a short hover delay, on keyboard focus, or on tap; Escape closes it.
 * @api title  bold first line
 * @api text   body text
 * @api icon   true → renders the round (i) trigger button; otherwise wraps the slotted element
 */
export default class OnbPop extends LightningElement {
    @api title = '';
    @api text = '';
    @api icon = false;
    @api label = '';

    open = false;
    side = 'bottom';
    tipStyle = 'left:0;top:0';
    showT;
    hideT;
    _place = false;

    get isIcon() { return !!this.icon; }
    get iconLabel() { return this.label || 'About ' + (this.title || 'this'); }
    get tipClass() { return 'popover-tip' + (this.open ? ' is-open' : ''); }

    show() {
        clearTimeout(this.hideT);
        this.open = true;
        this._place = true;
    }
    hide(delay) {
        clearTimeout(this.showT);
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        this.hideT = setTimeout(() => { this.open = false; }, delay || 0);
    }
    renderedCallback() {
        if (!this._place) return;
        this._place = false;
        const wrap = this.template.querySelector('.onb-pop'), tip = this.template.querySelector('.popover-tip');
        if (!wrap || !tip) return;
        const r = wrap.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight, m = 10;
        const left = Math.max(m, Math.min(window.innerWidth - w - m, r.left + r.width / 2 - w / 2));
        const below = r.bottom + h + 12 < window.innerHeight;
        const top = below ? r.bottom + 10 : r.top - h - 10;
        this.side = below ? 'bottom' : 'top';
        this.tipStyle = 'left:' + left + 'px;top:' + top + 'px;--arrow-x:' + Math.max(14, Math.min(w - 14, r.left + r.width / 2 - left)) + 'px';
    }
    handleEnter() {
        clearTimeout(this.showT);
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        this.showT = setTimeout(() => this.show(), 280);
    }
    handleLeave() { this.hide(160); }
    handleFocusIn() { this.show(); }
    handleFocusOut() { this.hide(100); }
    handleClick(e) {
        if (!this.isIcon) return;
        e.preventDefault();
        e.stopPropagation();
        if (this.open) this.hide(); else this.show();
    }
    handleKey(e) { if (e.key === 'Escape') this.hide(); }
    disconnectedCallback() { clearTimeout(this.showT); clearTimeout(this.hideT); }
}
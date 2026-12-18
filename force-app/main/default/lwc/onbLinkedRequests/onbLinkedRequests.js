import { LightningElement, api } from 'lwc';
import { fire } from 'c/onbUtils';

/**
 * c-onb-linked-requests - compact sub-request chips on the right of the application title.
 * Each chip (SR number + status colour + lock while it holds submission) opens a small popover:
 *   Go to step   → the step where the request lives (na-goto / ntr-goto)
 *   View details → the request drawer (lr-view)
 *   Hide         → hide a finished request (lr-dismiss)
 * @api vm  Journey.linkedVm(): { parentRef, title, count, items[] }
 */
export default class OnbLinkedRequests extends LightningElement {
    @api vm = { items: [] };
    open = '';
    _inside = false;
    _docClick;
    _docKey;

    connectedCallback() {
        this._docClick = () => { if (!this._inside) this.open = ''; this._inside = false; };
        this._docKey = (e) => { if (e.key === 'Escape' && this.open) { const k = this.open; this.open = ''; this.focusChip(k); } };
        document.addEventListener('click', this._docClick);
        document.addEventListener('keydown', this._docKey);
    }
    disconnectedCallback() {
        document.removeEventListener('click', this._docClick);
        document.removeEventListener('keydown', this._docKey);
    }
    markInside() { this._inside = true; }

    get groupAria() { return (this.vm.title || 'Linked requests') + ' of ' + (this.vm.parentRef || ''); }
    get items() {
        const list = this.vm.items || [];
        return list.map((x) => Object.assign({}, x, {
            open: this.open === x.key,
            expanded: String(this.open === x.key),
            chipCls: 'lrc-chip is-' + x.tone + (x.hold ? ' is-hold' : '') + (this.open === x.key ? ' is-open' : ''),
            popCls: 'lrc-pop is-' + x.tone,
            chipTitle: x.title + ' · ' + x.status + (x.hold ? ' · submission on hold' : ''),
            chipAria: x.title + ' ' + x.ref + ', ' + x.status + (x.hold ? ', submission on hold' : '')
        }));
    }
    focusChip(k) {
        const b = this.template.querySelector('.lrc-chip[data-key="' + k + '"]');
        if (b) b.focus();
    }
    toggle(e) { const k = e.currentTarget.dataset.key; this.open = this.open === k ? '' : k; }
    go(e) { const a = e.currentTarget.dataset.act; this.open = ''; fire(this, a); }
    details(e) { const k = e.currentTarget.dataset.key; this.open = ''; fire(this, 'lr-view', { key: k }); }
    dismiss(e) { const k = e.currentTarget.dataset.key; this.open = ''; fire(this, 'lr-dismiss', { key: k }); }
}

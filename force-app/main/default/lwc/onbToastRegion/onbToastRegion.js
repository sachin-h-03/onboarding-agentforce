import { LightningElement, api } from 'lwc';

/** c-onb-toast-region - prototype CMA.toast. @api toasts [{ id, title, message, kind, leaving }] · fires dismiss { id } */
export default class OnbToastRegion extends LightningElement {
    @api toasts = [];

    get items() {
        return (this.toasts || []).map((t) => ({
            ...t,
            cls: 'toast toast--' + (t.kind || 'success') + (t.leaving ? ' is-leaving' : ''),
            role: t.kind === 'error' ? 'alert' : 'status',
            icon: t.kind === 'error' || t.kind === 'warning' ? 'alert' : t.kind === 'info' ? 'info' : 'check-circle'
        }));
    }
    handleDismiss(e) { this.dispatchEvent(new CustomEvent('dismiss', { detail: { id: e.currentTarget.dataset.id } })); }
}
import { LightningElement, api } from 'lwc';
import { fire, registerFocusTargets, syncTextareas } from 'c/onbUtils';
import store from 'c/onbStore';
import explainReturnItem from '@salesforce/apex/OnbPortalAiController.explainReturnItem';

const POLL_MS = 2000;
const POLL_MAX = 20; // ~40 s

/**
 * c-onb-correction-panel (prototype corrPanelHtml). @api items from Journey.corrPanelVm() · fires onbaction: corr-resp {id, text}
 *
 * "Explain this" (P6): a plain-language explanation of a returned item - why it was returned and what to do - written
 * by AI when the officer returned it (OnbPortalAiController.explainReturnItem). Only for a real request in Salesforce;
 * the officer's comment stays on screen above it as the authority.
 */
export default class OnbCorrectionPanel extends LightningElement {
    @api items = [];
    explain = {}; // item id -> { open, loading, summary, steps[], error }
    _timers = [];

    renderedCallback() { registerFocusTargets(this.template); syncTextareas(this.template); }
    disconnectedCallback() { this._timers.forEach((t) => clearTimeout(t)); }

    get canExplain() { const app = store.isReal() ? store.getApp() : null; return !!(app && app.sfId); }
    get lang() { return store.getPref('lang', 'en') === 'ar' ? 'ar' : 'en'; }

    get rows() {
        const can = this.canExplain;
        return (this.items || []).map((it) => {
            const x = this.explain[it.id] || {};
            return {
                ...it,
                canExplain: can,
                explainOpen: !!x.open,
                explainLoading: !!x.loading,
                explainError: x.error || '',
                explainSummary: x.summary || '',
                explainSteps: (x.steps || []).map((t, i) => ({ key: it.id + 's' + i, text: t })),
                explainLabel: x.open ? 'Hide explanation' : 'Explain this',
                explainAria: (x.open ? 'Hide the explanation of ' : 'Explain ') + it.title,
                explainId: 'corr-x-' + it.id
            };
        });
    }

    handleReply(e) { fire(this, 'corr-resp', { id: e.target.dataset.id, text: e.target.value }); }

    toggleExplain(e) {
        const id = e.currentTarget.dataset.id, x = this.explain[id];
        if (x && (x.summary || x.loading)) { this.set(id, { open: !x.open }); return; }
        this.set(id, { open: true, loading: true, error: '' });
        this.fetch(id, true, 0);
    }
    fetch(id, request, n) {
        const app = store.getApp(), lang = this.lang;
        explainReturnItem({ requestId: app.sfId, itemKey: id, lang, request })
            .then((r) => {
                if (r.status === 'ready') { this.set(id, { loading: false, summary: r.summary, steps: r.steps || [] }); return; }
                if (r.status === 'pending' && n < POLL_MAX) {
                    // eslint-disable-next-line @lwc/lwc/no-async-operation
                    this._timers.push(setTimeout(() => this.fetch(id, false, n + 1), POLL_MS));
                    return;
                }
                this.set(id, { loading: false, error: r.message || 'The explanation is taking longer than usual. Try again in a minute.' });
            })
            .catch(() => this.set(id, { loading: false, error: 'The explanation could not be loaded. Try again in a minute.' }));
    }
    set(id, patch) { this.explain = { ...this.explain, [id]: { ...(this.explain[id] || {}), ...patch } }; }
}

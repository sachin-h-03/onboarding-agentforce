import { LightningElement, api } from 'lwc';

/**
 * c-onb-reply-options - buttons in the Entity Concierge chat (Custom Lightning Type onbReplyOptions, Enhanced Chat v2).
 * A click sends the option's text as the applicant's own message; they can always type instead.
 * A set of buttons works once, and only while it is the newest one: an old "Yes, save" must not be clickable later.
 * @api value { cardJson } from OnbShowReplyOptionsAction · @api configuration injected by the chat (util.sendTextMessage)
 */
const USED_KEY = 'onb.chat.usedOptions';
const CONFIRM_MS = 15 * 60 * 1000; // a confirmation is only good for the values just shown
const cards = new Set(); // the sets of buttons on screen

function used() { try { return JSON.parse(window.sessionStorage.getItem(USED_KEY)) || {}; } catch (e) { return {}; } }
function markUsed(id, key) {
    try { window.sessionStorage.setItem(USED_KEY, JSON.stringify({ ...used(), [id]: key })); } catch (e) { /* storage blocked: the lock lasts until reload */ }
}

export default class OnbReplyOptions extends LightningElement {
    @api configuration;

    _card = {};
    chosen = '';
    stale = false;
    failed = false;

    @api get value() { return this._value; }
    set value(v) {
        this._value = v;
        let card = {};
        try {
            const raw = v && v.cardJson;
            card = (typeof raw === 'string' ? JSON.parse(raw) : raw) || {};
        } catch (e) { card = {}; }
        this._card = card;
        this.chosen = used()[card.id] || '';
        this.refreshAll();
    }

    connectedCallback() { cards.add(this); this.refreshAll(); }
    disconnectedCallback() { cards.delete(this); }

    get at() { return this._card.at || 0; }
    get hasOptions() { return (this._card.options || []).length > 0; }
    get locked() { return !!this.chosen || this.stale; }
    get rootClass() { return 'card' + (this.locked ? ' is-locked' : ''); }
    get options() {
        return (this._card.options || []).map((o, i) => {
            const key = String(i), on = this.chosen === key;
            return { ...o, key, pressed: String(on), cls: 'opt' + (o.primary ? ' opt--primary' : '') + (on ? ' is-chosen' : '') };
        });
    }
    get note() {
        if (this.failed) return 'That did not go through. Please type your answer below.';
        return this.locked ? '' : 'Or type your answer below.';
    }

    refreshAll() {
        const newest = Math.max(0, ...[...cards].map((c) => c.at));
        cards.forEach((c) => { c.stale = c.at < newest; });
    }

    handleClick(e) {
        if (this.locked) return;
        if (this._card.kind === 'confirm' && Date.now() - this.at > CONFIRM_MS) { this.stale = true; return; }
        const key = e.currentTarget.dataset.key, option = this._card.options[Number(key)];
        const util = this.configuration && this.configuration.util;
        if (!util || !util.sendTextMessage) { this.failed = true; return; }
        this.failed = false;
        this.chosen = key;
        Promise.resolve()
            .then(() => util.sendTextMessage(option.say))
            .then(() => markUsed(this._card.id, key))
            .catch(() => { this.chosen = ''; this.failed = true; });
    }
}

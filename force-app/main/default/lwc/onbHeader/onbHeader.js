import { LightningElement, api } from 'lwc';
import ONBOARDING_ASSETS from '@salesforce/resourceUrl/onboardingAssets';
import { SCENARIOS, SCENARIO_KEYS } from 'c/onbDummyData';
import { SUPPORT } from 'c/onbContentConfig';
import { rule } from 'c/onbRules';
import { fire, toast, fmtDate } from 'c/onbUtils';

/**
 * c-onb-header - onboarding header (prototype renderHeader in js/app.js).
 * No global search, no company switcher: the applicant only has their application.
 * @api user, scenario, showScenario, lang, notifications [{...read}], appId
 * fires onbaction: home, service, tour, scenario {value}, lang, markread, readnotif {id}, reset, signout
 * @api guideTarget(key) - element for the guided tour ('help')
 */
export default class OnbHeader extends LightningElement {
    @api user = {};
    @api scenario = 'draft';
    @api showScenario = false;
    @api showActAs = false; // applicant / simulated officer switch (also shown for real requests, without scenarios)
    @api lang = 'en';
    @api notifications = [];
    @api appId = '';
    @api actingAs = 'applicant'; // demo: 'applicant' | 'officer' (simulated Authority case officer)

    logoUrl = ONBOARDING_ASSETS + '/img/cma-logo.png';
    menu = '';
    feedbackOpen = false;
    ticketOpen = false;
    confirm = null;
    rating = 4;
    ticket = { category: '', description: '' };
    ticketErrors = {};
    _inside = false;
    _docClick;
    _docKey;

    /* ---------------- popover menus ---------------- */
    connectedCallback() {
        this._docClick = () => { if (!this._inside) this.menu = ''; this._inside = false; };
        this._docKey = (e) => { if (e.key === 'Escape') this.menu = ''; };
        document.addEventListener('click', this._docClick);
        document.addEventListener('keydown', this._docKey);
    }
    disconnectedCallback() {
        document.removeEventListener('click', this._docClick);
        document.removeEventListener('keydown', this._docKey);
    }
    markInside() { this._inside = true; }
    toggleMenu(e) {
        const m = e.currentTarget.dataset.menu;
        this.menu = this.menu === m ? '' : m;
    }
    get helpOpen() { return this.menu === 'help'; }
    get notifOpen() { return this.menu === 'notif'; }
    get profileOpen() { return this.menu === 'profile'; }
    get helpExpanded() { return String(this.helpOpen); }
    get notifExpanded() { return String(this.notifOpen); }
    get profileExpanded() { return String(this.profileOpen); }

    get scenarioOptions() { return SCENARIO_KEYS.map((k) => ({ value: k, label: SCENARIOS[k].label, selected: k === this.scenario })); }
    get langLabel() { return this.lang === 'ar' ? 'English' : 'العربية'; }
    get langAttr() { return this.lang === 'ar' ? 'en' : 'ar'; }
    get telHref() { return 'tel:' + SUPPORT.phone; }
    get mailHref() { return 'mailto:' + SUPPORT.email; }
    get unread() { return (this.notifications || []).filter((n) => n.unread && !n.read).length; }
    get notifLabel() { return 'Notifications, ' + this.unread + ' unread'; }
    get notifList() {
        return (this.notifications || []).map((n) => ({
            ...n, time: fmtDate(n.time),
            cls: 'notif' + (n.unread && !n.read ? ' is-unread' : ''),
            iconCls: 'notif__icon notif__icon--' + n.kind
        }));
    }

    handleHome(e) { e.preventDefault(); this.menu = ''; fire(this, 'nav', { view: 'home' }); }
    handleTour() { this.menu = ''; fire(this, 'tour'); }
    /** In-app guidance: an element of the header the guided tour can point at ('help') */
    @api guideTarget(key) { return key === 'help' ? this.template.querySelector('[data-menu="help"]') : null; }
    handleService(e) { e.preventDefault(); this.menu = ''; fire(this, 'nav', { view: 'service' }); }
    handleScenario(e) { fire(this, 'scenario', { value: e.target.value }); }
    get isOfficer() { return this.actingAs === 'officer'; }
    get applicantPressed() { return String(!this.isOfficer); }
    get officerPressed() { return String(this.isOfficer); }
    get productLabel() { return this.isOfficer ? 'Authority review (simulated)' : 'Company Onboarding'; }
    handleActAs(e) { const v = e.currentTarget.dataset.v; this.menu = ''; if (v !== this.actingAs) fire(this, 'act-as', { value: v }); }
    handleLang() { fire(this, 'lang'); }
    handleMarkRead() { fire(this, 'markread'); toast(this, 'All notifications marked as read'); }
    handleNotif(e) {
        e.preventDefault(); this.menu = '';
        const ds = e.currentTarget.dataset;
        fire(this, 'readnotif', { id: ds.id });
        // a linked-request notification goes to the step where that request lives; the others go to the application home
        if (ds.req) fire(this, 'lr-goto', { key: ds.req }); else fire(this, 'nav', { view: 'home' });
    }

    /* ---------------- feedback ---------------- */
    get ratings() { return ['Very poor', 'Poor', 'Okay', 'Good', 'Excellent'].map((l, i) => ({ label: l, value: String(i + 1), pressed: String(this.rating === i + 1) })); }
    get feedbackActions() { return [{ key: 'cancel', label: 'Cancel', close: true }, { key: 'send', label: 'Send feedback', variant: 'primary' }]; }
    handleFeedback() { this.menu = ''; this.rating = 4; this.feedbackOpen = true; }
    handleRating(e) { this.rating = parseInt(e.currentTarget.dataset.v, 10); }
    sendFeedback() { this.feedbackOpen = false; toast(this, 'Thank you for your feedback', 'Your response has been recorded.'); }

    /* ---------------- ask your case officer ---------------- */
    @api openTicket() { this.menu = ''; this.ticket = { category: '', description: '' }; this.ticketErrors = {}; this.ticketOpen = true; }
    handleTicket() { this.openTicket(); }
    get ticketActions() { return [{ key: 'cancel', label: 'Cancel', close: true }, { key: 'send', label: 'Submit ticket', variant: 'primary' }]; }
    get ticketCatCls() { return 'field' + (this.ticketErrors.category ? ' has-error' : ''); }
    get ticketDescCls() { return 'field' + (this.ticketErrors.description ? ' has-error' : ''); }
    get ticketCatInvalid() { return this.ticketErrors.category ? 'true' : null; }
    get ticketDescInvalid() { return this.ticketErrors.description ? 'true' : null; }
    handleTicketInput(e) {
        const k = e.target.dataset.tk;
        this.ticket = { ...this.ticket, [k]: e.target.value };
        if (this.ticketErrors[k]) this.ticketErrors = { ...this.ticketErrors, [k]: this.ticketError(k) };
    }
    ticketError(k) {
        return k === 'category' ? rule({ type: 'select', label: 'Category', required: true }, this.ticket.category)
            : rule({ type: 'textarea', label: 'Describe the issue', required: true, minlength: 10 }, this.ticket.description);
    }
    preventSubmit(e) { e.preventDefault(); }
    sendTicket() {
        const errs = { category: this.ticketError('category'), description: this.ticketError('description') };
        this.ticketErrors = errs;
        if (errs.category || errs.description) {
            const bad = this.template.querySelector(errs.category ? '[data-tk="category"]' : '[data-tk="description"]');
            if (bad) bad.focus();
            return;
        }
        this.ticketOpen = false;
        toast(this, 'Message MSG-' + Math.floor(10000 + Math.random() * 89999) + ' created', 'We have emailed you a confirmation.');
    }

    /* ---------------- reset / sign out ---------------- */
    askReset() {
        this.menu = '';
        this.confirm = { kind: 'reset', title: 'Reset demonstration data?', message: 'This clears drafts, submissions and uploads saved in this browser session and restores the original dummy data.',
            actions: [{ key: 'cancel', label: 'Cancel', close: true }, { key: 'ok', label: 'Reset data', variant: 'primary' }] };
    }
    askSignOut() {
        this.menu = '';
        this.confirm = { kind: 'signout', title: 'Sign out?', message: 'Any unsaved changes on this page will be lost. Saved progress stays on your application.',
            actions: [{ key: 'cancel', label: 'Cancel', close: true }, { key: 'ok', label: 'Sign out', variant: 'primary' }] };
    }
    handleConfirm() {
        const kind = this.confirm.kind;
        this.confirm = null;
        if (kind === 'reset') fire(this, 'reset');
        else toast(this, 'Signed out (simulated)', 'This demonstration has no login - in production this calls the Experience Cloud logout URL.', 'info');
    }
    closeModals() { this.feedbackOpen = false; this.ticketOpen = false; this.confirm = null; }
}
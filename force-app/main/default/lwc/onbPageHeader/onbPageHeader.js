import { LightningElement, api } from 'lwc';
import { fire } from 'c/onbUtils';

/** c-onb-page-header (prototype CMA.ui.pageHeader). @api crumbs [{label, view}], title, desc · slots: desc, actions */
export default class OnbPageHeader extends LightningElement {
    @api crumbs = [];
    @api title = '';
    @api desc = '';
    @api richDesc = false; // true when the parent fills the "desc" slot

    get showDesc() { return !!this.desc || !!this.richDesc; }

    get hasCrumbs() { return (this.crumbs || []).length > 0; }
    get crumbList() { const n = (this.crumbs || []).length; return (this.crumbs || []).map((c, i) => ({ ...c, key: 'c' + i, last: i === n - 1 })); }
    handleCrumb(e) { e.preventDefault(); fire(this, 'nav', { view: e.currentTarget.dataset.view }); }
}
import { LightningElement, api } from 'lwc';
import { ACTIVITIES } from 'c/onbServiceConfig';
import { activityByName } from 'c/onbEngine';
import { fire, registerFocusTargets } from 'c/onbUtils';

/**
 * c-onb-activity-picker (prototype activitiesHtml / actUi).
 * Left: category chips + search + catalogue with descriptions. Right: selected activities with a mandatory main activity.
 * @api selected [], main, error · fires onbaction: act-toggle {name}, act-remove {name}, act-main {name}
 */
export default class OnbActivityPicker extends LightningElement {
    @api selected = [];
    @api main = '';
    @api error = '';

    q = '';
    cat = 'All';
    open = {};
    _t;

    renderedCallback() { registerFocusTargets(this.template); }

    get wrapClass() { return 'field span-2' + (this.error ? ' has-error' : ''); }
    get sel() { return this.selected || []; }
    get cats() {
        const cats = ['All'];
        ACTIVITIES.forEach((a) => { if (cats.indexOf(a.category) < 0) cats.push(a.category); });
        return cats.map((c) => ({ key: c, value: c, label: c === 'All' ? 'All categories' : c, pressed: String(this.cat === c),
            count: c === 'All' ? ACTIVITIES.length : ACTIVITIES.filter((a) => a.category === c).length }));
    }
    get filtered() {
        const q = this.q.toLowerCase();
        return ACTIVITIES.filter((a) => (this.cat === 'All' || a.category === this.cat) && (!q || (a.name + ' ' + a.desc + ' ' + a.category).toLowerCase().indexOf(q) > -1));
    }
    get filteredCount() { return this.filtered.length; }
    get hasResults() { return this.filtered.length > 0; }
    get list() {
        return this.filtered.map((a) => {
            const added = this.sel.indexOf(a.name) > -1, isOpen = !!this.open[a.name], long = a.desc.length > 150;
            return { ...a, key: a.name, cls: 'act-item' + (added ? ' is-added' : ''), long, descCls: 'act-item__desc' + (long && !isOpen ? ' is-clamped' : ''),
                expanded: String(isOpen), moreLabel: isOpen ? 'Show less' : 'Read full description', pressed: String(added),
                aria: (added ? 'Remove ' : 'Add ') + a.name, btnIcon: added ? 'check' : 'plus', btnLabel: added ? 'Added' : 'Add' };
        });
    }
    get selCount() { return this.sel.length; }
    get hasSelected() { return this.sel.length > 0; }
    get mainChosen() { return this.sel.indexOf(this.main) > -1; }
    get selectedRows() {
        return this.sel.map((n) => ({ key: n, name: n, category: activityByName(n).category, isMain: n === this.main, cls: n === this.main ? 'is-main' : '',
            mainAria: 'Set ' + n + ' as main activity', removeAria: 'Remove ' + n }));
    }

    handleSearch(e) {
        const v = e.target.value;
        clearTimeout(this._t);
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        this._t = setTimeout(() => { this.q = v.trim(); }, 120);
    }
    handleCat(e) { this.cat = e.currentTarget.dataset.cat; }
    handleMore(e) { const n = e.currentTarget.dataset.name; this.open = { ...this.open, [n]: !this.open[n] }; }
    handleToggle(e) { fire(this, 'act-toggle', { name: e.currentTarget.dataset.name }); }
    handleRemove(e) { fire(this, 'act-remove', { name: e.currentTarget.dataset.name }); }
    handleMain(e) { fire(this, 'act-main', { name: e.target.value }); }
}
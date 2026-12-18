import { LightningElement } from 'lwc';
import TERMS, { clauses, plainText, DISCLAIMER } from 'c/onbLegalTerms';
import { SERVICE } from 'c/onbServiceConfig';
import { toast, download, fmtDate } from 'c/onbUtils';

/** c-onb-terms-document - full terms with reading progress (prototype CMA.legal.documentHtml + bindTermsProgress). Slot: acceptance checkbox. */
export default class OnbTermsDocument extends LightningElement {
    terms = TERMS;
    disclaimer = DISCLAIMER;
    clauses = clauses();
    max = 0;
    _init = false;

    get meta() { return 'Version ' + TERMS.version + ' · Effective ' + fmtDate(TERMS.effective); }
    get barStyle() { return 'width:' + this.max + '%'; }
    get progressText() { return this.max >= 99 ? 'Read in full' : this.max + '% read'; }
    get progressCls() { return 'terms-progress' + (this.max >= 99 ? ' is-done' : ''); }
    renderedCallback() { if (!this._init) { this._init = true; this.handleScroll(); } }
    handleScroll() {
        const doc = this.refs.doc;
        if (!doc) return;
        const p = doc.scrollHeight <= doc.clientHeight ? 100 : Math.round((doc.scrollTop / (doc.scrollHeight - doc.clientHeight)) * 100);
        if (p > this.max) this.max = p;
    }
    downloadTerms() { download(SERVICE.name.replace(/\W+/g, '_') + '_Terms_and_Conditions.txt', plainText(fmtDate)); toast(this, 'Terms downloaded'); }
}
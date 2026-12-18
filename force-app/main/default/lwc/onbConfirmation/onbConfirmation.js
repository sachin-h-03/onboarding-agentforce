import { LightningElement, api } from 'lwc';
import { SERVICE } from 'c/onbServiceConfig';
import { CONFIRMATION } from 'c/onbContentConfig';
import { USER } from 'c/onbDummyData';
import { fire, toast, fmtDate, download, copyText } from 'c/onbUtils';

/**
 * c-onb-confirmation (prototype renderConfirmation / resubmitCorrections screen).
 * @api app, paid (card payment), fees, company, resubmitted ({ officer, items[] } after corrections)
 */
export default class OnbConfirmation extends LightningElement {
    @api app = {};
    @api paid = false;
    @api fees;
    @api company = '';
    @api resubmitted;
    @api stage2 = false; // Stage 2 documents were submitted
    @api user; // the signed-in applicant (sample user when absent)
    get email() { return (this.user && this.user.email) || USER.email; }

    get serviceTitle() { return SERVICE.name; } // the journey can be replaced after load
    _focused = false;

    renderedCallback() {
        if (this._focused) return;
        this._focused = true;
        if (this.refs.heading) this.refs.heading.focus();
        try { window.scrollTo(0, 0); } catch (e) { /* ignore */ }
    }
    get isSubmitted() { return !this.resubmitted; }
    get s2() { return CONFIRMATION.stage2; }
    get isDocs() { return !!(this.resubmitted && this.resubmitted.docs); }
    get pageTitle() { return this.stage2 ? this.s2.title : this.isSubmitted ? CONFIRMATION.title : this.isDocs ? 'Documents sent' : 'Corrections sent'; }
    get crumbs() { return [{ label: 'My application', view: 'home' }, { label: this.isSubmitted ? 'Submitted' : this.isDocs ? 'Documents sent' : 'Corrections sent' }]; }
    get heading() { return this.stage2 ? this.s2.heading : this.isSubmitted ? CONFIRMATION.heading : this.isDocs ? 'Your documents are with the Authority' : 'Your corrections are back with the Authority'; }
    get lead() {
        if (this.stage2) return 'We have received your Stage 2 documents. A confirmation email has been sent to ' + this.email + ' (simulated).';
        return this.isSubmitted ? 'We have received Stage 1 of your application' + (this.paid ? ' and payment' : '') + '. A confirmation email has been sent to ' + this.email + ' (simulated).'
            : 'The ' + this.resubmitted.officer + ' will check only the ' + this.resubmitted.items.length + (this.isDocs ? ' documents you uploaded.' : ' items you corrected.') + ' We’ll email ' + this.email + ' when there’s an update.';
    }
    get submittedOn() { return fmtDate(this.stage2 && this.app.stage2SubmittedOn ? this.app.stage2SubmittedOn : this.app.submittedOn); }
    get homeLabel() { return this.isSubmitted ? 'Track my application' : 'Back to my application'; }
    get nextSteps() {
        const s = CONFIRMATION.nextSteps;
        if (this.stage2) return this.s2.nextSteps.map((x, i) => ({ key: 'n' + i, n: i + 1, title: x.title, text: x.text }));
        return [
            { key: 'a', n: 1, title: this.paid ? s[0].paidTitle : s[0].unpaidTitle, text: this.paid ? s[0].paidText : s[0].unpaidText },
            { key: 'b', n: 2, title: s[1].title, text: s[1].text },
            { key: 'c', n: 3, title: s[2].title, text: s[2].text }
        ];
    }
    home() { fire(this, 'nav', { view: 'home' }); }
    copyRef() { copyText(this.app.srNo); toast(this, 'Request number copied'); }
    ack() {
        download('Acknowledgement_' + this.app.srNo + '.txt', 'Acknowledgement\nRequest No: ' + this.app.srNo + '\nService: ' + SERVICE.name + '\nSubmitted: ' + fmtDate(this.app.submittedOn) +
            '\nCompany: ' + this.company + (this.stage2 ? '\nStage 2 documents' : this.fees ? '\nStage 1 · Amount: ' + this.fees.totalLabel : '') + '\n\n(Demonstration acknowledgement - no record was created in Salesforce.)');
    }
}
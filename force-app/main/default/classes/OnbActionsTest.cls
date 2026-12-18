@IsTest
private class OnbActionsTest {
    static String answers() {
        return JSON.serialize(OnbTestFactory.FZLLC_ANSWERS);
    }

    @IsTest
    static void evaluateSetupOptions() {
        System.runAs(OnbTestFactory.agentUser()) {
            OnbEvaluateSetupOptionsAction.Request empty = new OnbEvaluateSetupOptionsAction.Request();
            empty.answersJson = '{}';
            OnbEvaluateSetupOptionsAction.Request full = new OnbEvaluateSetupOptionsAction.Request();
            full.answersJson = answers();
            OnbEvaluateSetupOptionsAction.Request bad = new OnbEvaluateSetupOptionsAction.Request();
            bad.answersJson = 'not json';

            List<OnbEvaluateSetupOptionsAction.Result> res = OnbEvaluateSetupOptionsAction.run(
                new List<OnbEvaluateSetupOptionsAction.Request>{ empty, full, bad }
            );
            Assert.isFalse(res[0].complete);
            Assert.isTrue(res[0].nextQuestionJson.contains('"key":"entity"'));
            Assert.isTrue(res[1].complete);
            Assert.isTrue(res[1].recommendationJson.contains('fzllc'));
            Assert.isFalse(res[2].success);
        }
    }

    @IsTest
    static void createListReadinessAndUpdate() {
        System.runAs(OnbTestFactory.agentUser()) {
            Contact c = OnbTestFactory.contact('Applicant');

            OnbCreateDraftApplicationAction.Request cr = new OnbCreateDraftApplicationAction.Request();
            cr.contactId = c.Id;
            cr.answersJson = answers();
            cr.companyName = 'Falcon Media';
            cr.confirmed = true;
            OnbCreateDraftApplicationAction.Result created = OnbCreateDraftApplicationAction.run(
                new List<OnbCreateDraftApplicationAction.Request>{ cr }
            )[0];
            Assert.isTrue(created.success, created.message);

            OnbGetMyApplicationsAction.Request lr = new OnbGetMyApplicationsAction.Request();
            lr.contactId = c.Id;
            OnbGetMyApplicationsAction.Result listed = OnbGetMyApplicationsAction.run(new List<OnbGetMyApplicationsAction.Request>{ lr })[0];
            Assert.areEqual(1, listed.applicationCount);
            Assert.isTrue(listed.applicationsJson.contains(created.applicationId));

            OnbGetApplicationReadinessAction.Request rr = new OnbGetApplicationReadinessAction.Request();
            rr.contactId = c.Id;
            rr.applicationId = created.applicationId;
            OnbGetApplicationReadinessAction.Result ready = OnbGetApplicationReadinessAction.run(
                new List<OnbGetApplicationReadinessAction.Request>{ rr }
            )[0];
            Assert.isTrue(ready.success);
            Assert.isFalse(ready.readyToSubmit);
            Assert.isTrue(ready.gapsJson.contains('FIELD_MISSING'));

            OnbUpdateApplicationFieldsAction.Request ur = new OnbUpdateApplicationFieldsAction.Request();
            ur.contactId = c.Id;
            ur.applicationId = created.applicationId;
            ur.changesJson = '{"name1En": "Falcon Media", "contactEmail": "bad"}';
            ur.confirmed = true;
            OnbUpdateApplicationFieldsAction.Result updated = OnbUpdateApplicationFieldsAction.run(
                new List<OnbUpdateApplicationFieldsAction.Request>{ ur }
            )[0];
            Assert.isTrue(updated.success, updated.message);
            Assert.isTrue(updated.appliedJson.contains('name1En'));
            Assert.isTrue(updated.rejectedJson.contains('contactEmail'));
            Assert.isNotNull(updated.percent);
        }
    }

    @IsTest
    static void badIdsAndStrangersGetNotFound() {
        System.runAs(OnbTestFactory.agentUser()) {
            Contact owner = OnbTestFactory.contact('Owner');
            Contact stranger = OnbTestFactory.contact('Stranger');
            Service_Request__c sr = OnbTestFactory.request(owner.Id, 'Draft', null);

            OnbGetApplicationReadinessAction.Request a = new OnbGetApplicationReadinessAction.Request();
            a.contactId = stranger.Id;
            a.applicationId = sr.Id;
            OnbGetApplicationReadinessAction.Request b = new OnbGetApplicationReadinessAction.Request();
            b.contactId = owner.Id;
            b.applicationId = 'garbage';
            OnbGetApplicationReadinessAction.Request d = new OnbGetApplicationReadinessAction.Request();
            d.contactId = sr.Id; // not a contact id
            d.applicationId = sr.Id;
            List<OnbGetApplicationReadinessAction.Result> res = OnbGetApplicationReadinessAction.run(
                new List<OnbGetApplicationReadinessAction.Request>{ a, b, d }
            );
            Assert.areEqual(OnbAccess.NOT_FOUND, res[0].message);
            Assert.areEqual(OnbAccess.NOT_FOUND, res[1].message);
            Assert.isTrue(res[2].message.contains('No verified applicant'));

            OnbUpdateApplicationFieldsAction.Request u = new OnbUpdateApplicationFieldsAction.Request();
            u.contactId = owner.Id;
            u.applicationId = sr.Id;
            u.changesJson = '[1,2]';
            u.confirmed = true;
            Assert.isFalse(OnbUpdateApplicationFieldsAction.run(new List<OnbUpdateApplicationFieldsAction.Request>{ u })[0].success);
        }
    }

    @IsTest
    static void portalUserCannotActAsSomeoneElse() {
        System.runAs(OnbTestFactory.agentUser()) {
            Contact me = OnbTestFactory.contact('Me');
            Contact owner = OnbTestFactory.contact('Owner');
            Service_Request__c theirs = OnbTestFactory.request(owner.Id, 'Draft', null);
            OnbAccess.portalContactOverride = me.Id; // the signed-in portal user's own contact always wins

            OnbGetOpenReturnItemsAction.Request r = new OnbGetOpenReturnItemsAction.Request();
            r.contactId = owner.Id;
            r.applicationId = theirs.Id;
            Assert.areEqual(OnbAccess.NOT_FOUND, OnbGetOpenReturnItemsAction.run(new List<OnbGetOpenReturnItemsAction.Request>{ r })[0].message);
        }
    }

    @IsTest
    static void openReturnItems() {
        System.runAs(OnbTestFactory.agentUser()) {
            Contact c = OnbTestFactory.contact('Applicant');
            Service_Request__c sr = OnbTestFactory.request(c.Id, 'Returned for correction', null);
            Service_Request__c clean = OnbTestFactory.request(c.Id, 'Under review', null);
            OnbTestFactory.openRound(sr.Id, new List<List<String>>{ new List<String>{ 'fields', 'initial', 'contactEmail' } });

            OnbGetOpenReturnItemsAction.Request a = new OnbGetOpenReturnItemsAction.Request();
            a.contactId = c.Id;
            a.applicationId = sr.Id;
            OnbGetOpenReturnItemsAction.Request b = new OnbGetOpenReturnItemsAction.Request();
            b.contactId = c.Id;
            b.applicationId = clean.Id;
            List<OnbGetOpenReturnItemsAction.Result> res = OnbGetOpenReturnItemsAction.run(new List<OnbGetOpenReturnItemsAction.Request>{ a, b });
            Assert.isTrue(res[0].hasOpenReturn);
            Assert.areEqual(Date.today().addDays(10), res[0].dueDate);
            Assert.isTrue(res[0].returnJson.contains('Contact email') || res[0].returnJson.contains('contactEmail'));
            Assert.isTrue(res[1].success);
            Assert.isFalse(res[1].hasOpenReturn);
        }
    }

    @IsTest
    static void feeEstimate() {
        System.runAs(OnbTestFactory.agentUser()) {
            OnbGetFeeEstimateAction.Request ok = new OnbGetFeeEstimateAction.Request();
            ok.entityType = 'fzllc';
            ok.activityCount = 6;
            OnbGetFeeEstimateAction.Request bad = new OnbGetFeeEstimateAction.Request();
            bad.entityType = 'sole-trader';
            List<OnbGetFeeEstimateAction.Result> res = OnbGetFeeEstimateAction.run(new List<OnbGetFeeEstimateAction.Request>{ ok, bad });
            Assert.isTrue(res[0].success);
            Assert.areEqual(OnbFeeService.estimate('fzllc', 6).totalDueNow, res[0].totalDueNow);
            Assert.isFalse(res[1].success);
        }
    }
}

@IsTest
private class OnbActivityServiceTest {
    @TestSetup
    static void catalogue() {
        insert new List<Business_Activity__c>{
            new Business_Activity__c(Name = 'Film Production', Category__c = 'Film & TV', Active__c = true),
            new Business_Activity__c(Name = 'TV Programme Production', Category__c = 'Film & TV', Active__c = true),
            new Business_Activity__c(Name = 'Animation', Category__c = 'General Media', Active__c = true),
            new Business_Activity__c(Name = 'Advertising', Category__c = 'General Media', Active__c = true),
            new Business_Activity__c(Name = 'Retired Activity', Category__c = 'General Media', Active__c = false)
        };
    }

    static OnbSetBusinessActivitiesAction.Request req(Id contactId, Id appId, String add, String remove, String main) {
        OnbSetBusinessActivitiesAction.Request r = new OnbSetBusinessActivitiesAction.Request();
        r.contactId = contactId;
        r.applicationId = appId;
        r.addActivities = add;
        r.removeActivities = remove;
        r.mainActivity = main;
        r.confirmed = true;
        return r;
    }

    static OnbSetBusinessActivitiesAction.Result run(OnbSetBusinessActivitiesAction.Request r) {
        return OnbSetBusinessActivitiesAction.run(new List<OnbSetBusinessActivitiesAction.Request>{ r })[0];
    }

    static List<Licensed_Activity__c> licensed(Id appId) {
        return [SELECT Business_Activity__r.Name, Main__c FROM Licensed_Activity__c WHERE Service_Request__c = :appId ORDER BY Business_Activity__r.Name];
    }

    @IsTest
    static void addsActivitiesToFormDataAndChildRecords() {
        System.runAs(OnbTestFactory.agentUser()) {
            Contact c = OnbTestFactory.contact('Applicant');
            Service_Request__c r = OnbTestFactory.request(c.Id, 'Draft', null);

            OnbSetBusinessActivitiesAction.Result res = run(req(c.Id, r.Id, 'film production, Animation', null, null));
            Assert.isTrue(res.success, res.message);
            Assert.areEqual('Film Production, Animation', res.activities);
            Assert.areEqual('Film Production', res.mainActivity, 'the first activity added becomes main');
            Assert.areEqual(0, res.extraActivityFee);

            Map<String, Object> data = OnbTestFactory.data(r.Id);
            Assert.areEqual(new List<Object>{ 'Film Production', 'Animation' }, data.get('activities'));
            Assert.areEqual('Film Production', data.get('mainActivity'));
            List<Licensed_Activity__c> rows = licensed(r.Id);
            Assert.areEqual(2, rows.size());
            Assert.isFalse(rows[0].Main__c); // Animation
            Assert.isTrue(rows[1].Main__c); // Film Production
            Assert.isFalse(res.gapsJson.contains('ACTIVITY_MISSING'));
            Assert.isFalse(res.gapsJson.contains('MAIN_ACTIVITY'));
        }
    }

    @IsTest
    static void removesAndMovesTheMainActivity() {
        System.runAs(OnbTestFactory.agentUser()) {
            Contact c = OnbTestFactory.contact('Applicant');
            Service_Request__c r = OnbTestFactory.request(c.Id, 'Draft', null);
            run(req(c.Id, r.Id, '["Film Production","Animation","Advertising"]', null, null));

            OnbSetBusinessActivitiesAction.Result res = run(req(c.Id, r.Id, null, 'Film Production', null));
            Assert.isTrue(res.success, res.message);
            Assert.areEqual('Animation, Advertising', res.activities);
            Assert.areEqual('Animation', res.mainActivity, 'removing the main makes the first remaining one main');

            res = run(req(c.Id, r.Id, null, null, 'advertising'));
            Assert.areEqual('Advertising', res.mainActivity);
            List<Licensed_Activity__c> rows = licensed(r.Id);
            Assert.areEqual(2, rows.size());
            Assert.isTrue(rows[0].Main__c); // Advertising
            Assert.isFalse(rows[1].Main__c); // Animation
        }
    }

    @IsTest
    static void reportsNamesItCannotMatch() {
        System.runAs(OnbTestFactory.agentUser()) {
            Contact c = OnbTestFactory.contact('Applicant');
            Service_Request__c r = OnbTestFactory.request(c.Id, 'Draft', null);

            // "Production" matches two activities, "Retired Activity" is inactive, "Cooking" is unknown.
            OnbSetBusinessActivitiesAction.Result res = run(req(c.Id, r.Id, 'Production, Retired Activity, Cooking', null, null));
            Assert.isFalse(res.success);
            Assert.areEqual('Production, Retired Activity, Cooking', res.notRecognised);
            Assert.isTrue(res.availableActivities.contains('Film Production (Film & TV)'));
            Assert.isFalse(res.availableActivities.contains('Retired'));
            Assert.areEqual(0, licensed(r.Id).size());

            res = run(req(c.Id, r.Id, 'TV, Cooking', null, null));
            Assert.isTrue(res.success, 'a unique partial match is saved');
            Assert.areEqual('TV Programme Production', res.activities);
            Assert.areEqual('Cooking', res.notRecognised);
        }
    }

    @IsTest
    static void refusesWithoutConfirmationAccessOrDraftStatus() {
        System.runAs(OnbTestFactory.agentUser()) {
            Contact c = OnbTestFactory.contact('Applicant');
            Contact other = OnbTestFactory.contact('Other');
            Service_Request__c draft = OnbTestFactory.request(c.Id, 'Draft', null);
            Service_Request__c submitted = OnbTestFactory.request(c.Id, 'Submitted', null);

            OnbSetBusinessActivitiesAction.Request notConfirmed = req(c.Id, draft.Id, 'Animation', null, null);
            notConfirmed.confirmed = false;
            Assert.isFalse(run(notConfirmed).success);
            Assert.areEqual(OnbAccess.NOT_FOUND, run(req(other.Id, draft.Id, 'Animation', null, null)).message);
            Assert.isTrue(run(req(c.Id, submitted.Id, 'Animation', null, null)).message.contains('with the Authority'));
            Assert.isTrue(run(req(c.Id, draft.Id, null, null, null)).message.startsWith('Give at least one'));
            Assert.areEqual(0, licensed(draft.Id).size());
        }
    }

    @IsTest
    static void chargesForActivitiesBeyondTheIncludedFive() {
        List<Business_Activity__c> more = new List<Business_Activity__c>();
        for (String n : new List<String>{ 'Book Publishing', 'Music Production', 'Game Development' }) {
            more.add(new Business_Activity__c(Name = n, Category__c = 'General Media', Active__c = true));
        }
        insert more;
        System.runAs(OnbTestFactory.agentUser()) {
            Contact c = OnbTestFactory.contact('Applicant');
            Service_Request__c r = OnbTestFactory.request(c.Id, 'Draft', null);
            OnbSetBusinessActivitiesAction.Result res = run(
                req(c.Id, r.Id, 'Film Production, TV Programme Production, Animation, Advertising, Book Publishing, Music Production, Game Development', null, null)
            );
            Assert.isTrue(res.success, res.message);
            Assert.areEqual(2000, res.extraActivityFee);
        }
    }
}

@IsTest
private class OnbSaveApplicationChangesActionTest {
    @TestSetup
    static void catalogue() {
        insert new List<Business_Activity__c>{
            new Business_Activity__c(Name = 'Film Production', Category__c = 'Film & TV', Active__c = true),
            new Business_Activity__c(Name = 'Animation', Category__c = 'General Media', Active__c = true),
            new Business_Activity__c(Name = 'Advertising', Category__c = 'General Media', Active__c = true)
        };
    }

    static OnbSaveApplicationChangesAction.Result run(OnbSaveApplicationChangesAction.Request r) {
        return OnbSaveApplicationChangesAction.run(new List<OnbSaveApplicationChangesAction.Request>{ r })[0];
    }

    static OnbSaveApplicationChangesAction.Request req(Id contactId, String changes) {
        OnbSaveApplicationChangesAction.Request r = new OnbSaveApplicationChangesAction.Request();
        r.contactId = contactId;
        r.changesJson = changes;
        r.confirmed = true;
        return r;
    }

    static Map<String, Object> data(Id appId) {
        return (Map<String, Object>) JSON.deserializeUntyped(
            [SELECT Application_Data__c FROM Service_Request__c WHERE Id = :appId].Application_Data__c
        );
    }

    @IsTest
    static void savesFieldsAndActivitiesInOneCallWithoutAnId() {
        Contact c = OnbTestFactory.contact('Applicant');
        Service_Request__c app = OnbTestFactory.request(c.Id, 'Draft', new Map<String, Object>{ 'activities' => new List<String>{ 'Animation' } });
        OnbSaveApplicationChangesAction.Result res;
        System.runAs(OnbTestFactory.agentUser()) {
            OnbSaveApplicationChangesAction.Request r = req(c.Id, '{"name1En": "Silverline Studio"}');
            r.activities = 'Advertising, Film Production';
            r.mainActivity = 'Film Production';
            res = run(r);
        }
        Assert.isTrue(res.success, res.message);
        Assert.areEqual(app.Id, res.applicationId);
        Assert.isTrue(res.message.startsWith('Saved on '), res.message);
        Assert.isTrue(res.message.contains('Silverline Studio'), res.message);
        Assert.isNotNull(res.percent);
        Map<String, Object> d = data(app.Id);
        Assert.areEqual('Silverline Studio', d.get('name1En'));
        Assert.areEqual(new List<Object>{ 'Advertising', 'Film Production' }, d.get('activities'), 'the full list replaces Animation');
        Assert.areEqual('Film Production', d.get('mainActivity'));
    }

    @IsTest
    static void picksTheDraftOverASubmittedApplication() {
        Contact c = OnbTestFactory.contact('Applicant');
        OnbTestFactory.request(c.Id, 'Submitted', null);
        Service_Request__c draft = OnbTestFactory.request(c.Id, 'Draft', null);
        System.runAs(OnbTestFactory.agentUser()) {
            Assert.areEqual(draft.Id, run(req(c.Id, '{"name1En": "Falcon"}')).applicationId);
        }
    }

    @IsTest
    static void reportsWhatWasNotSaved() {
        Contact c = OnbTestFactory.contact('Applicant');
        OnbTestFactory.request(c.Id, 'Draft', null);
        OnbSaveApplicationChangesAction.Result res;
        System.runAs(OnbTestFactory.agentUser()) {
            OnbSaveApplicationChangesAction.Request r = req(c.Id, '{"contactEmail": "not an email"}');
            r.activities = 'Cooking';
            res = run(r);
        }
        Assert.isFalse(res.success, res.message);
        Assert.isTrue(res.message.contains('Not saved'), res.message);
        Assert.isTrue(res.message.contains('Cooking'), res.message);
    }

    @IsTest
    static void refusesUnconfirmedEmptyAndMissingApplications() {
        Contact c = OnbTestFactory.contact('Applicant');
        Contact stranger = OnbTestFactory.contact('Stranger');
        Service_Request__c app = OnbTestFactory.request(c.Id, 'Draft', null);
        System.runAs(OnbTestFactory.agentUser()) {
            OnbSaveApplicationChangesAction.Request unconfirmed = req(c.Id, '{"name1En": "X"}');
            unconfirmed.confirmed = false;
            Assert.isFalse(run(unconfirmed).success);
            Assert.isFalse(run(req(c.Id, '')).success);
            Assert.isTrue(run(req(stranger.Id, '{"name1En": "X"}')).message.contains('no application'));
            OnbSaveApplicationChangesAction.Request other = req(stranger.Id, '{"name1En": "X"}');
            other.applicationId = app.Id;
            Assert.isFalse(run(other).success);
        }
        Assert.isNull(data(app.Id).get('name1En'));
    }

    @IsTest
    static void refusesWhenEverythingIsWithTheAuthority() {
        Contact c = OnbTestFactory.contact('Applicant');
        OnbTestFactory.request(c.Id, 'Submitted', null);
        System.runAs(OnbTestFactory.agentUser()) {
            OnbSaveApplicationChangesAction.Result res = run(req(c.Id, '{"name1En": "X"}'));
            Assert.isFalse(res.success);
            Assert.isTrue(res.message.contains('with the Authority'), res.message);
        }
    }

    @IsTest
    static void mapsEverydayNamesToFormFields() {
        Map<String, Object> out = OnbSaveApplicationChangesAction.canonical(
            new Map<String, Object>{ 'email' => 'a@b.com', 'Company Name' => 'Orbit', 'name2En' => 'Two', 'shoeSize' => '9' }
        );
        Assert.areEqual('a@b.com', out.get('contactEmail'));
        Assert.areEqual('Orbit', out.get('name1En'));
        Assert.areEqual('Two', out.get('name2En'));
        Assert.areEqual('9', out.get('shoeSize'), 'unknown keys pass through and are reported as not saved');
    }

    @IsTest
    static void savesOnTheApplicationOpenedInThePortal() {
        Contact c = OnbTestFactory.contact('Applicant');
        Service_Request__c onScreen = OnbTestFactory.request(c.Id, 'Draft', null);
        Service_Request__c newer = OnbTestFactory.request(c.Id, 'Draft', null);
        update new Service_Request__c(Id = onScreen.Id, Portal_Opened_At__c = System.now());
        update new Service_Request__c(Id = newer.Id, Application_Data__c = '{}'); // modified last, but not on screen
        System.runAs(OnbTestFactory.agentUser()) {
            Assert.areEqual(onScreen.Id, run(req(c.Id, '{"name1En": "Falcon"}')).applicationId, 'the agent changes the record on screen');
        }
        Assert.areEqual('Falcon', data(onScreen.Id).get('name1En'));
    }

    static OnbCreateDraftApplicationAction.Result createDraft(Id contactId, String answers, String name, Boolean startNew) {
        OnbCreateDraftApplicationAction.Request r = new OnbCreateDraftApplicationAction.Request();
        r.contactId = contactId;
        r.answersJson = answers;
        r.companyName = name;
        r.confirmed = true;
        r.startNew = startNew;
        return OnbCreateDraftApplicationAction.run(new List<OnbCreateDraftApplicationAction.Request>{ r })[0];
    }

    @IsTest
    static void setupAnswersGoOnTheCurrentDraftInsteadOfANewOne() {
        Contact c = OnbTestFactory.contact('Applicant');
        Service_Request__c draft = OnbTestFactory.request(c.Id, 'Draft', null);
        OnbCreateDraftApplicationAction.Result res;
        System.runAs(OnbTestFactory.agentUser()) {
            res = createDraft(c.Id, '{"entity":"fzllc","holders":"individuals","facility":"Flexi desk","regulated":"no"}', 'Lumen Frame Media', false);
        }
        Assert.isTrue(res.success, res.message);
        Assert.areEqual(draft.Id, res.applicationId);
        Assert.isTrue(res.message.contains('no new application was started'), res.message);
        Assert.areEqual(1, [SELECT COUNT() FROM Service_Request__c WHERE Applicant__c = :c.Id]);
        Service_Request__c saved = [SELECT Facility__c FROM Service_Request__c WHERE Id = :draft.Id];
        Assert.areEqual('flexi', saved.Facility__c, 'the label is stored as its configured code');
        Assert.areEqual('Lumen Frame Media', data(draft.Id).get('name1En'), 'the working name becomes proposed name 1');
    }

    @IsTest
    static void startNewIsRefusedWhileAnApplicationIsOpen() {
        Contact c = OnbTestFactory.contact('Applicant');
        Service_Request__c draft = OnbTestFactory.request(c.Id, 'Draft', null);
        OnbCreateDraftApplicationAction.Result res;
        System.runAs(OnbTestFactory.agentUser()) {
            res = createDraft(c.Id, JSON.serialize(OnbTestFactory.FZLLC_ANSWERS), 'Second Co', true);
        }
        Assert.isFalse(res.success, 'one application at a time');
        Assert.isTrue(res.message.contains('Only one application can be open at a time'), res.message);
        Assert.areEqual(1, [SELECT COUNT() FROM Service_Request__c WHERE Applicant__c = :c.Id]);
    }

    @IsTest
    static void startNewCreatesASeparateDraftWithItsNameOnceTheOldOneIsCancelled() {
        Contact c = OnbTestFactory.contact('Applicant');
        Service_Request__c old = OnbTestFactory.request(c.Id, 'Cancelled', null);
        OnbCreateDraftApplicationAction.Result res;
        System.runAs(OnbTestFactory.agentUser()) {
            res = createDraft(c.Id, JSON.serialize(OnbTestFactory.FZLLC_ANSWERS), 'Second Co', true);
        }
        Assert.isTrue(res.success, res.message);
        Assert.areNotEqual(old.Id, res.applicationId);
        Assert.areEqual(2, [SELECT COUNT() FROM Service_Request__c WHERE Applicant__c = :c.Id]);
        Assert.areEqual('Second Co', data(res.applicationId).get('name1En'));
    }

    @IsTest
    static void unconfirmedSetupAnswersAreNotSavedOnTheDraft() {
        Contact c = OnbTestFactory.contact('Applicant');
        Service_Request__c draft = OnbTestFactory.request(c.Id, 'Draft', null);
        OnbCreateDraftApplicationAction.Request r = new OnbCreateDraftApplicationAction.Request();
        r.contactId = c.Id;
        r.answersJson = '{"facility":"flexi"}';
        r.confirmed = false;
        OnbCreateDraftApplicationAction.Result res;
        System.runAs(OnbTestFactory.agentUser()) {
            res = OnbCreateDraftApplicationAction.run(new List<OnbCreateDraftApplicationAction.Request>{ r })[0];
        }
        Assert.isFalse(res.success, res.message);
        Assert.areEqual('office', [SELECT Facility__c FROM Service_Request__c WHERE Id = :draft.Id].Facility__c);
    }

    @IsTest
    static void noIdentityIsRefusedAndLogged() {
        Contact c = OnbTestFactory.contact('Applicant');
        Service_Request__c app = OnbTestFactory.request(c.Id, 'Draft', null);
        OnbSaveApplicationChangesAction.Result res;
        System.runAs(OnbTestFactory.agentUser()) {
            OnbSaveApplicationChangesAction.Request r = req(null, '{"name1En": "Falcon"}');
            r.sessionId = app.Id; // not a messaging session: never used as identity
            res = run(r);
        }
        Assert.isFalse(res.success);
        Assert.isTrue(res.message.startsWith('Nothing was saved'), res.message);
        Assert.areEqual(1, [SELECT COUNT() FROM Agent_Action_Audit__c WHERE Action__c = 'SaveApplicationChanges' AND Outcome__c = 'Rejected']);
        Assert.isNull(data(app.Id).get('name1En'));
    }

    @IsTest
    static void aGivenContactStillWinsOverTheSession() {
        Contact c = OnbTestFactory.contact('Applicant');
        Service_Request__c app = OnbTestFactory.request(c.Id, 'Draft', null);
        System.runAs(OnbTestFactory.agentUser()) {
            OnbSaveApplicationChangesAction.Request r = req(c.Id, '{"name1En": "Falcon"}');
            r.sessionId = 'not-an-id';
            Assert.isTrue(run(r).success);
        }
        Assert.areEqual('Falcon', data(app.Id).get('name1En'));
        Assert.isNull(OnbAccess.sessionContactId('0Mwak00000MFKRZCA5'), 'an unknown messaging session gives no contact');
    }

    @IsTest
    static void portalApplicantSavesOwnApplicationAndCannotActForOthers() {
        Contact c = OnbTestFactory.contact('Applicant');
        Contact other = OnbTestFactory.contact('Other');
        Service_Request__c mine = OnbTestFactory.request(c.Id, 'Draft', null);
        Service_Request__c theirs = OnbTestFactory.request(other.Id, 'Draft', null);
        OnbAccess.portalContactOverride = c.Id; // the portal chat runs the action as the signed-in applicant
        Assert.isTrue(OnbAccess.actsAsPortalUser());
        OnbSaveApplicationChangesAction.Request r = req(other.Id, '{"name2En": "Test Beta"}'); // a passed-in id is ignored
        r.activities = 'Animation';
        OnbSaveApplicationChangesAction.Result res = run(r);
        Assert.isTrue(res.success, res.message);
        Assert.areEqual(mine.Id, res.applicationId);
        Assert.areEqual('Test Beta', data(mine.Id).get('name2En'));
        Assert.isNull(data(theirs.Id).get('name2En'));
    }
}

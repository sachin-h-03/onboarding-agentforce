@IsTest
private class OnbPortalControllerTest {
    static Map<String, Object> seed() {
        return new Map<String, Object>{ 'entity' => 'fzllc', 'legalEntity' => 'FZ-LLC', 'name1En' => 'Agent Name', 'website' => 'old.example.com' };
    }

    static String state(String naStatus, String submittedOn) {
        Map<String, Object> app = new Map<String, Object>{ 'history' => new List<Object>(), 'submittedOn' => submittedOn };
        if (naStatus != null) {
            app.put('nameApproval', new Map<String, Object>{ 'status' => naStatus, 'ref' => 'SR-1-NA' });
        }
        return JSON.serialize(new Map<String, Object>{ 'app' => app, 'draft' => new Map<String, Object>{ 'current' => 2 } });
    }

    static Service_Request__c reread(Id id) {
        return [
            SELECT Status__c, Submitted_On__c, Entity_Type__c, Holders__c, Name_Approval_Status__c, Portal_State__c, Correction_Draft__c,
                Journey_Version__c, Journey_Snapshot__c
            FROM Service_Request__c
            WHERE Id = :id
        ];
    }

    @IsTest
    static void listsTheApplicantsRequests() {
        Contact c = OnbTestFactory.contact('Applicant');
        Assert.isNull(OnbPortalController.getMyRequests(), 'internal users get nothing');

        OnbAccess.portalContactOverride = c.Id;
        OnbPortalController.PortalData none = OnbPortalController.getMyRequests();
        Assert.areEqual('Applicant', none.user.lastName);
        Assert.areEqual(0, none.requests.size());

        Service_Request__c r = OnbTestFactory.request(c.Id, 'Under review', seed());
        OnbPortalController.PortalData data = OnbPortalController.getMyRequests();
        Assert.areEqual(1, data.requests.size());
        OnbPortalController.PortalRequest p = data.requests[0];
        Assert.areEqual(r.Id, p.id);
        Assert.isTrue(p.srNo.startsWith('SR-'));
        Assert.areEqual('Under review', p.status);
        Assert.areEqual(1, p.stage, 'a new application is in Stage 1');

        update new Service_Request__c(Id = r.Id, Stage__c = 2, Status__c = 'Documents required');
        Assert.areEqual(2, OnbPortalController.getMyRequests().requests[0].stage, 'the Authority opened Stage 2');
        Assert.isTrue(p.dataJson.contains('Agent Name'));
        Assert.isNotNull(p.version);
        Assert.isNotNull(p.createdOn);
    }

    @IsTest
    static void createsADraft() {
        Contact c = OnbTestFactory.contact('Applicant');
        try {
            OnbPortalController.createRequest();
            Assert.fail('internal users cannot start an application here');
        } catch (AuraHandledException e) {
            Assert.isNotNull(e);
        }

        OnbAccess.portalContactOverride = c.Id;
        OnbPortalController.PortalRequest p = OnbPortalController.createRequest();
        Service_Request__c r = [SELECT Status__c, Applicant__c, Service_Code__c, Name_Approval_Status__c FROM Service_Request__c WHERE Id = :p.id];
        Assert.areEqual('Draft', r.Status__c);
        Assert.areEqual(c.Id, r.Applicant__c);
        Assert.areEqual(OnbApplicationService.SERVICE_CODE, r.Service_Code__c);
        Assert.areEqual('None', r.Name_Approval_Status__c);
        Assert.areEqual('{}', p.dataJson);
        Assert.areEqual(1, OnbPortalController.getMyRequests().requests.size());
    }

    @IsTest
    static void oneApplicationAtATimeAndCancelledAreHidden() {
        Contact c = OnbTestFactory.contact('Applicant');
        Service_Request__c open = OnbTestFactory.request(c.Id, 'Under review', seed());
        OnbAccess.portalContactOverride = c.Id;
        try {
            OnbPortalController.createRequest();
            Assert.fail('a second application must be refused while one is open');
        } catch (AuraHandledException e) {
            Assert.isNotNull(e);
        }
        Assert.areEqual(1, [SELECT COUNT() FROM Service_Request__c WHERE Applicant__c = :c.Id]);

        update new Service_Request__c(Id = open.Id, Status__c = 'Cancelled');
        Assert.areEqual(0, OnbPortalController.getMyRequests().requests.size(), 'cancelled applications are not shown');
        OnbPortalController.PortalRequest p = OnbPortalController.createRequest();
        List<OnbPortalController.PortalRequest> shown = OnbPortalController.getMyRequests().requests;
        Assert.areEqual(1, shown.size(), 'only the open application');
        Assert.areEqual(p.id, shown[0].id);
    }

    @IsTest
    static void savesAnswersStateAndStatus() {
        Contact c = OnbTestFactory.contact('Applicant');
        Service_Request__c r = OnbTestFactory.request(c.Id, 'Draft', seed());
        OnbAccess.portalContactOverride = c.Id;

        Map<String, Object> changes = new Map<String, Object>{
            'contactEmail' => 'me@example.com',
            'website' => '', // cleared
            'holders' => 'corporates',
            'ownership' => OnbShareholderRuleTest.ownership(new List<String>{ 'corporate' }),
            'officers' => new List<Object>{ new Map<String, Object>{ 'name' => 'A Director' } },
            'bad key!' => 'ignored'
        };
        Test.startTest();
        OnbPortalController.SaveResult res = OnbPortalController.saveRequest(
            r.Id, JSON.serialize(changes), state('Submitted', '2026-12-01'), '{"data":{"website":"x"}}', 'Under review'
        );
        Test.stopTest();

        Assert.isTrue(res.success);
        Map<String, Object> data = OnbTestFactory.data(r.Id);
        Assert.areEqual('me@example.com', data.get('contactEmail'));
        Assert.isFalse(data.containsKey('website'));
        Assert.isFalse(data.containsKey('bad key!'));
        Assert.isNotNull(data.get('officers'));
        Assert.areEqual('Agent Name', data.get('name1En'), 'answers the portal did not send are kept');
        Assert.areEqual(JSON.serialize(data), res.request.dataJson);

        Service_Request__c after = reread(r.Id);
        Assert.areEqual('Under review', after.Status__c);
        Assert.areEqual(Date.today(), after.Submitted_On__c, 'the server sets the submitted date, not the browser');
        Assert.areEqual('fzllc', after.Entity_Type__c);
        Assert.areEqual('corporates', after.Holders__c);
        Assert.areEqual('Submitted', after.Name_Approval_Status__c);
        Assert.isTrue(after.Portal_State__c.contains('SR-1-NA'));
        Assert.isTrue(after.Correction_Draft__c.contains('"website":"x"'));
        Assert.isNotNull(after.Journey_Version__c, 'the journey the applicant submitted with is kept');
        Assert.areEqual(after.Journey_Version__c, res.request.journeyVersion);
        Assert.areEqual(OnbJourneyService.liveJson(), after.Journey_Snapshot__c);

        Agent_Action_Audit__c audit = [SELECT Action__c, Channel__c, Message__c FROM Agent_Action_Audit__c WHERE Service_Request__c = :r.Id];
        Assert.areEqual('PortalSaveRequest', audit.Action__c);
        Assert.areEqual('Portal', audit.Channel__c);
        Assert.isTrue(audit.Message__c.contains('Under review'));
    }

    @IsTest
    static void clearsDraftsAndIgnoresUnknownValues() {
        Contact c = OnbTestFactory.contact('Applicant');
        Service_Request__c r = OnbTestFactory.request(c.Id, 'Returned for correction', seed());
        update new Service_Request__c(Id = r.Id, Correction_Draft__c = '{"data":{}}');
        OnbAccess.portalContactOverride = c.Id;

        OnbPortalController.saveRequest(r.Id, '{"entity":"not-a-type"}', state(null, null), '', null);
        Service_Request__c after = reread(r.Id);
        Assert.isNull(after.Correction_Draft__c);
        Assert.isNull(after.Entity_Type__c, 'values outside the picklist are not written to the record');
        Assert.areEqual('None', after.Name_Approval_Status__c);
        Assert.areEqual('Returned for correction', after.Status__c, 'no status keeps the current one');
        Assert.areEqual(1, [SELECT COUNT() FROM Agent_Action_Audit__c WHERE Service_Request__c = :r.Id AND Action__c = 'PortalSaveRequest']);

        OnbPortalController.saveRequest(r.Id, '{}', state(null, null), null, null);
        Assert.areEqual(1, [SELECT COUNT() FROM Agent_Action_Audit__c WHERE Service_Request__c = :r.Id AND Action__c = 'PortalSaveRequest'], 'no audit row when nothing changed');
    }

    @IsTest
    static void refusesBadInput() {
        Contact c = OnbTestFactory.contact('Applicant');
        Service_Request__c r = OnbTestFactory.request(c.Id, 'Draft', seed());
        OnbAccess.portalContactOverride = c.Id;
        for (List<String> args : new List<List<String>>{
            new List<String>{ 'not json', null, null, null },
            new List<String>{ '{}', 'not json', null, null },
            new List<String>{ '{}', null, '[1]', null },
            new List<String>{ '{}', null, null, 'Not a status' }
        }) {
            try {
                OnbPortalController.saveRequest(r.Id, args[0], args[1], args[2], args[3]);
                Assert.fail('must be refused: ' + args);
            } catch (AuraHandledException e) {
                Assert.isNotNull(e);
            }
        }
        Assert.areEqual('Draft', reread(r.Id).Status__c);
    }

    @IsTest
    static void refusesOtherApplicantsAndInternalUsers() {
        Contact owner = OnbTestFactory.contact('Owner');
        Contact other = OnbTestFactory.contact('Other');
        Service_Request__c r = OnbTestFactory.request(owner.Id, 'Draft', seed());

        OnbAccess.portalContactOverride = other.Id;
        Assert.areEqual(0, OnbPortalController.getMyRequests().requests.size());
        try {
            OnbPortalController.saveRequest(r.Id, '{"contactEmail":"x@example.com"}', null, null, 'Licence issued');
            Assert.fail('another applicant must not save');
        } catch (AuraHandledException e) {
            Assert.isNotNull(e);
        }

        OnbAccess.portalContactOverride = null; // the test user is internal: no contact
        try {
            OnbPortalController.saveRequest(r.Id, '{"contactEmail":"x@example.com"}', null, null, null);
            Assert.fail('internal users must not save through the portal');
        } catch (AuraHandledException e) {
            Assert.isNotNull(e);
        }
        Assert.isFalse(OnbTestFactory.data(r.Id).containsKey('contactEmail'));
        Assert.areEqual('Draft', reread(r.Id).Status__c);
    }

    @IsTest
    static void partyWithPortalAccessCanSave() {
        Contact owner = OnbTestFactory.contact('Owner');
        Contact director = OnbTestFactory.contact('Director');
        Service_Request__c r = OnbTestFactory.request(owner.Id, 'Draft', seed());
        OnbTestFactory.party(r.Id, director.Id, true);
        OnbAccess.portalContactOverride = director.Id;

        Assert.areEqual(1, OnbPortalController.getMyRequests().requests.size());
        OnbPortalController.SaveResult res = OnbPortalController.saveRequest(r.Id, '{"contactEmail":"d@example.com"}', null, null, null);
        Assert.isTrue(res.success);
        Assert.areEqual('d@example.com', OnbTestFactory.data(r.Id).get('contactEmail'));
    }

    @IsTest
    static void refusesOfficerOnlyStatusAndNameDecisions() {
        Contact c = OnbTestFactory.contact('Applicant');
        Service_Request__c r = OnbTestFactory.request(c.Id, 'Draft', seed());
        OnbAccess.portalContactOverride = c.Id;

        OnbPortalController.SaveResult res = OnbPortalController.saveRequest(
            r.Id, '{"contactEmail":"me@example.com"}', state('Approved', null), null, 'Licence issued'
        );
        Assert.isFalse(res.success);
        Assert.isTrue(res.message.contains('Licence issued'), res.message);
        Assert.isTrue(res.message.contains('name approval'), res.message);
        Service_Request__c after = reread(r.Id);
        Assert.areEqual('Draft', after.Status__c);
        Assert.areEqual('None', after.Name_Approval_Status__c);
        Assert.isNull(after.Submitted_On__c);
        Assert.isFalse(after.Portal_State__c.contains('Approved'), 'the portal state follows the record');
        Assert.areEqual('me@example.com', OnbTestFactory.data(r.Id).get('contactEmail'), 'allowed answers are still saved');
        Assert.areEqual(1, [SELECT COUNT() FROM Agent_Action_Audit__c WHERE Service_Request__c = :r.Id AND Outcome__c = 'Rejected']);
    }

    @IsTest
    static void keepsTheStoredNameApprovalWhenTheStateHasNone() {
        Contact c = OnbTestFactory.contact('Applicant');
        Service_Request__c r = OnbTestFactory.request(c.Id, 'Draft', seed());
        update new Service_Request__c(Id = r.Id, Name_Approval_Status__c = 'Approved');
        OnbAccess.portalContactOverride = c.Id;

        Assert.isTrue(OnbPortalController.saveRequest(r.Id, '{}', state(null, null), null, null).success);
        Assert.areEqual('Approved', reread(r.Id).Name_Approval_Status__c);
        Assert.isFalse(OnbPortalController.saveRequest(r.Id, '{}', state('Submitted', null), null, null).success, 'cannot resubmit approved names');
        Assert.areEqual('Approved', reread(r.Id).Name_Approval_Status__c);
    }

    @IsTest
    static void locksAnswersWhileWithTheAuthority() {
        Contact c = OnbTestFactory.contact('Applicant');
        Service_Request__c r = OnbTestFactory.request(c.Id, 'Under review', seed());
        OnbAccess.portalContactOverride = c.Id;

        OnbPortalController.SaveResult res = OnbPortalController.saveRequest(r.Id, '{"name1En":"Changed"}', state(null, null), null, null);
        Assert.isFalse(res.success);
        Assert.areEqual('Agent Name', OnbTestFactory.data(r.Id).get('name1En'));
        Assert.isFalse(OnbPortalController.saveRequest(r.Id, '{}', state(null, null), null, 'Draft').success, 'cannot pull a request back to draft');
        Assert.areEqual('Under review', reread(r.Id).Status__c);
    }

    @IsTest
    static void allowsOnlyTheApplicantsOwnMoves() {
        Assert.isTrue(OnbPortalController.statusMove('Draft', 'Under review'));
        Assert.isTrue(OnbPortalController.statusMove('Returned for correction', 'Under review'));
        Assert.isTrue(OnbPortalController.statusMove('Documents requested', 'Under review'));
        Assert.isTrue(OnbPortalController.statusMove('Returned for payment', 'Payment under verification'));
        Assert.isTrue(OnbPortalController.statusMove('Under review', 'Under review'));
        Assert.isFalse(OnbPortalController.statusMove('Under review', 'Returned for correction'));
        Assert.isFalse(OnbPortalController.statusMove('Payment under verification', 'Licence issued'));
        Assert.isFalse(OnbPortalController.statusMove('Draft', 'Completed'));
        Assert.areEqual('Submitted', OnbPortalController.nameApprovalMove('Rejected', 'Submitted'));
        Assert.isNull(OnbPortalController.nameApprovalMove('Submitted', 'Approved'));
        Assert.isNull(OnbPortalController.nameApprovalMove('Submitted', 'None'));
    }

    @IsTest
    static void marksTheApplicationOnScreen() {
        Contact c = OnbTestFactory.contact('Applicant');
        Contact stranger = OnbTestFactory.contact('Stranger');
        Service_Request__c r = OnbTestFactory.request(c.Id, 'Draft', null);
        OnbAccess.portalContactOverride = c.Id;
        OnbPortalController.markOpened(r.Id);
        Assert.isNotNull([SELECT Portal_Opened_At__c FROM Service_Request__c WHERE Id = :r.Id].Portal_Opened_At__c);

        OnbAccess.portalContactOverride = stranger.Id;
        try {
            OnbPortalController.markOpened(r.Id);
            Assert.fail('another applicant cannot mark it');
        } catch (AuraHandledException e) {
            Assert.isNotNull(e);
        }
    }

    @IsTest
    static void servesTheSubmittedJourneyElseTheCurrentOne() {
        Contact c = OnbTestFactory.contact('Applicant');
        Contact stranger = OnbTestFactory.contact('Stranger');
        Service_Request__c r = OnbTestFactory.request(c.Id, 'Draft', null);
        OnbAccess.portalContactOverride = c.Id;
        String live = OnbJourneyService.liveJson();
        Assert.areEqual(live, OnbPortalController.getJourney(null), 'start screen: the current journey');
        Assert.areEqual(live, OnbPortalController.getJourney(r.Id), 'a draft: the current journey');

        update new Service_Request__c(Id = r.Id, Journey_Snapshot__c = '{"version":"old"}', Journey_Version__c = 'old');
        Assert.areEqual('{"version":"old"}', OnbPortalController.getJourney(r.Id), 'submitted: the journey it was submitted with');
        Assert.areEqual('old', OnbPortalController.getMyRequests().requests[0].journeyVersion);

        OnbAccess.portalContactOverride = stranger.Id;
        try {
            OnbPortalController.getJourney(r.Id);
            Assert.fail('another applicant cannot read it');
        } catch (AuraHandledException e) {
            Assert.isNotNull(e);
        }
    }
}

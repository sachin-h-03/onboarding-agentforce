@IsTest
private class OnbOfficerControllerTest {
    static Integer seq = 0;
    static Service_Request__c app(String status, Integer stage) {
        seq++;
        Contact c = OnbTestFactory.contact('Applicant' + seq); // distinct people: the org's duplicate rule blocks look-alikes
        Service_Request__c r = OnbTestFactory.request(c.Id, status, new Map<String, Object>{ 'entity' => 'fzllc', 'name1En' => 'Falcon Media' });
        update new Service_Request__c(Id = r.Id, Stage__c = stage, Portal_State__c = state(0, null));
        return r;
    }

    static String state(Integer rev, List<Object> corrections) {
        Map<String, Object> a = new Map<String, Object>{ 'history' => new List<Object>(), 'authorityRev' => rev };
        if (corrections != null) {
            a.put('corrections', corrections);
        }
        return JSON.serialize(new Map<String, Object>{ 'app' => a, 'draft' => new Map<String, Object>{ 'current' => 0 } });
    }

    static String version(Id id) {
        return OnbOfficerController.getApplication(id).version;
    }

    static final String DUE_BY = String.valueOf(Date.today().addDays(14)); // fixed once: the officer may be in another time zone
    static String correction() {
        return JSON.serialize(
            new Map<String, Object>{
                'stage' => 1,
                'dueBy' => DUE_BY,
                'officer' => 'Registration team',
                'summary' => 'Please correct these items.',
                'items' => new List<Object>{
                    new Map<String, Object>{ 'id' => 'c1', 'step' => 'initial', 'title' => 'Proposed name 2', 'comment' => 'Too close to a reserved name.', 'fields' => new List<Object>{ 'name2En' } },
                    new Map<String, Object>{ 'id' => 'c2', 'step' => 'officers', 'title' => 'Omar Hassan', 'comment' => 'Passport copy is illegible.',
                        'record' => new Map<String, Object>{ 'id' => 'o2', 'name' => 'Omar Hassan' }, 'scope' => 'record' },
                    new Map<String, Object>{ 'id' => 'c3', 'step' => 'activities', 'title' => 'Business Activities', 'comment' => 'Main activity does not fit.', 'scope' => 'step' }
                }
            }
        );
    }

    @IsTest
    static void returnSavesStatusStateAndReviewRound() {
        Service_Request__c r = app('Under review', 1);
        OnbOfficerController.DecisionResult res;
        System.runAs(OnbTestFactory.officer()) {
            res = OnbOfficerController.saveDecision(r.Id, 'return', state(0, null), correction(), version(r.Id));
        }
        Assert.isTrue(res.success);
        Service_Request__c after = [SELECT Status__c, Stage__c, Portal_State__c FROM Service_Request__c WHERE Id = :r.Id];
        Assert.areEqual('Returned for correction', after.Status__c);
        Assert.areEqual(1, after.Stage__c);
        Assert.areEqual(1, OnbOfficerController.authorityRev(after.Portal_State__c), 'the decision raises the revision');

        Review_Round__c round = [
            SELECT Round_Type__c, Status__c, Team__c, Due_Date__c, (SELECT Scope__c, Targets__c, Comment__c, Outcome__c FROM Review_Items__r ORDER BY Name)
            FROM Review_Round__c
            WHERE Service_Request__c = :r.Id
        ];
        Assert.areEqual('correction', round.Round_Type__c);
        Assert.areEqual('open', round.Status__c);
        Assert.areEqual('Registration team', round.Team__c);
        Assert.areEqual(Date.valueOf(DUE_BY), round.Due_Date__c);
        Assert.areEqual(3, round.Review_Items__r.size());
        Assert.areEqual('fields', round.Review_Items__r[0].Scope__c);
        Assert.areEqual('name2En', round.Review_Items__r[0].Targets__c);
        Assert.areEqual('record', round.Review_Items__r[1].Scope__c);
        Assert.areEqual('o2', round.Review_Items__r[1].Targets__c);
        Assert.areEqual('step', round.Review_Items__r[2].Scope__c);
        Assert.areEqual('open', round.Review_Items__r[2].Outcome__c);

        // the agent explains the same items
        OnbReturnService.ReturnRound rr = OnbReturnService.openRounds(new Set<Id>{ r.Id }).get(r.Id);
        Assert.isTrue(rr.open);
        Assert.areEqual(3, rr.items.size());
    }

    @IsTest
    static void returnMarksTheCopilotFindingsItCameFrom() {
        Service_Request__c r = app('Under review', 1);
        Consistency_Finding__c sent = new Consistency_Finding__c(Service_Request__c = r.Id, Rule__c = 'NAMES_SAME', Status__c = 'Open', Officer_Decision__c = 'Return to applicant');
        Consistency_Finding__c untouched = new Consistency_Finding__c(Service_Request__c = r.Id, Rule__c = 'GM_MISSING', Status__c = 'Open', Officer_Decision__c = 'Pending');
        insert new List<Consistency_Finding__c>{ sent, untouched };
        Map<String, Object> c = (Map<String, Object>) JSON.deserializeUntyped(correction());
        ((Map<String, Object>) ((List<Object>) c.get('items'))[0]).put('findings', new List<Object>{ sent.Id });
        System.runAs(OnbTestFactory.officer()) {
            OnbOfficerController.saveDecision(r.Id, 'return', state(0, null), JSON.serialize(c), version(r.Id));
        }
        Assert.areEqual('Returned', [SELECT Status__c FROM Consistency_Finding__c WHERE Id = :sent.Id].Status__c);
        Assert.areEqual('Open', [SELECT Status__c FROM Consistency_Finding__c WHERE Id = :untouched.Id].Status__c);
    }

    @IsTest
    static void returnNeedsItemsWithComments() {
        Service_Request__c r = app('Under review', 1);
        String noComment = JSON.serialize(new Map<String, Object>{ 'items' => new List<Object>{ new Map<String, Object>{ 'step' => 'initial', 'title' => 'x', 'comment' => 'no' } } });
        System.runAs(OnbTestFactory.officer()) {
            for (String c : new List<String>{ JSON.serialize(new Map<String, Object>{ 'items' => new List<Object>() }), noComment }) {
                try {
                    OnbOfficerController.saveDecision(r.Id, 'return', state(0, null), c, null);
                    Assert.fail('refused');
                } catch (AuraHandledException e) {
                    Assert.isNotNull(e);
                }
            }
        }
        Assert.areEqual('Under review', [SELECT Status__c FROM Service_Request__c WHERE Id = :r.Id].Status__c);
        Assert.areEqual(0, [SELECT COUNT() FROM Review_Round__c WHERE Service_Request__c = :r.Id]);
    }

    @IsTest
    static void approveStage1OpensStage2AndReservesTheName() {
        Service_Request__c r = app('Under review', 1);
        Map<String, Object> s = (Map<String, Object>) JSON.deserializeUntyped(state(0, null));
        ((Map<String, Object>) s.get('app')).put('nameApproval', new Map<String, Object>{ 'status' => 'Approved' });
        System.runAs(OnbTestFactory.officer()) {
            OnbOfficerController.saveDecision(r.Id, 'approve-1', JSON.serialize(s), null, version(r.Id));
        }
        Service_Request__c after = [SELECT Status__c, Stage__c, Name_Approval_Status__c, Portal_State__c FROM Service_Request__c WHERE Id = :r.Id];
        Assert.areEqual('Documents required', after.Status__c);
        Assert.areEqual(2, after.Stage__c);
        Assert.areEqual('Approved', after.Name_Approval_Status__c);
        Assert.isTrue(after.Portal_State__c.contains('"stage":2'));
    }

    @IsTest
    static void approveStage2IssuesTheLicence() {
        Service_Request__c r = app('Under review', 2);
        System.runAs(OnbTestFactory.officer()) {
            OnbOfficerController.saveDecision(r.Id, 'approve-2', state(0, null), null, null);
        }
        Assert.areEqual('Licence issued', [SELECT Status__c FROM Service_Request__c WHERE Id = :r.Id].Status__c);
    }

    @IsTest
    static void refusesWrongStatusStageVersionAndPortalUsers() {
        Service_Request__c draft = app('Draft', 1);
        Service_Request__c s1 = app('Under review', 1);
        System.runAs(OnbTestFactory.officer()) {
            List<List<String>> bad = new List<List<String>>{
                new List<String>{ draft.Id, 'return' }, // nothing submitted
                new List<String>{ s1.Id, 'approve-2' }, // Stage 1, not 2
                new List<String>{ s1.Id, 'unknown' }
            };
            for (List<String> b : bad) {
                try {
                    OnbOfficerController.saveDecision(b[0], b[1], state(0, null), correction(), null);
                    Assert.fail('refused: ' + b[1]);
                } catch (AuraHandledException e) {
                    Assert.isNotNull(e);
                }
            }
            try {
                OnbOfficerController.saveDecision(s1.Id, 'approve-1', state(0, null), null, '1');
                Assert.fail('an outdated version is refused');
            } catch (AuraHandledException e) {
                Assert.isNotNull(e);
            }
        }
        OnbAccess.portalContactOverride = [SELECT Applicant__c FROM Service_Request__c WHERE Id = :s1.Id].Applicant__c;
        try {
            OnbOfficerController.getApplication(s1.Id);
            Assert.fail('applicants cannot use the officer review');
        } catch (AuraHandledException e) {
            Assert.isNotNull(e);
        }
        Assert.areEqual('Under review', [SELECT Status__c FROM Service_Request__c WHERE Id = :s1.Id].Status__c);
    }

    @IsTest
    static void startReviewAndPaymentReceived() {
        Service_Request__c sub = app('Submitted', 1);
        Service_Request__c pay = app('Returned for payment', 1);
        System.runAs(OnbTestFactory.officer()) {
            OnbOfficerController.saveDecision(sub.Id, 'under-review', state(0, null), null, null);
            OnbOfficerController.saveDecision(pay.Id, 'payment-received', state(0, null), null, null);
        }
        Assert.areEqual('Under review', [SELECT Status__c FROM Service_Request__c WHERE Id = :sub.Id].Status__c);
        Assert.areEqual('Under review', [SELECT Status__c FROM Service_Request__c WHERE Id = :pay.Id].Status__c);
    }

    @IsTest
    static void portalCannotOverwriteADecisionAndResubmitClosesTheRound() {
        Service_Request__c r = app('Under review', 1);
        Id applicant = [SELECT Applicant__c FROM Service_Request__c WHERE Id = :r.Id].Applicant__c;
        System.runAs(OnbTestFactory.officer()) {
            OnbOfficerController.saveDecision(r.Id, 'return', state(0, null), correction(), null);
        }

        // a portal page still showing the state before the return: nothing is saved
        OnbAccess.portalContactOverride = applicant;
        OnbPortalController.SaveResult stale = OnbPortalController.saveRequest(r.Id, null, state(0, null), null, 'Under review');
        Assert.isTrue(stale.stale);
        Assert.areEqual('Returned for correction', [SELECT Status__c FROM Service_Request__c WHERE Id = :r.Id].Status__c);

        // the applicant corrected and resubmitted from the latest state
        List<Object> log = new List<Object>{
            new Map<String, Object>{ 'no' => 1, 'status' => 'resubmitted', 'items' => new List<Object>{
                new Map<String, Object>{ 'id' => 'c1', 'outcome' => 'changed', 'changes' => new List<Object>{
                    new Map<String, Object>{ 'kind' => 'diff', 'field' => 'name2En', 'label' => 'Proposed name 2', 'from' => 'Silverline Media FZ LLC', 'to' => 'Northwind Media FZ LLC' } } },
                new Map<String, Object>{ 'id' => 'c2', 'outcome' => 'note', 'note' => 'The passport is clear - see the new scan.' },
                new Map<String, Object>{ 'id' => 'c3', 'outcome' => 'changed' }
            } }
        };
        OnbPortalController.SaveResult ok = OnbPortalController.saveRequest(r.Id, null, state(1, log), null, 'Under review');
        Assert.isFalse(ok.stale);
        Assert.areEqual('Under review', [SELECT Status__c FROM Service_Request__c WHERE Id = :r.Id].Status__c);
        Review_Round__c round = [
            SELECT Status__c, Resubmitted_On__c, (SELECT Outcome__c, Applicant_Note__c, Changes_Json__c FROM Review_Items__r ORDER BY Name)
            FROM Review_Round__c
            WHERE Service_Request__c = :r.Id
        ];
        Assert.areEqual('resubmitted', round.Status__c);
        Assert.areEqual(Date.today(), round.Resubmitted_On__c);
        Assert.areEqual('changed', round.Review_Items__r[0].Outcome__c);
        Assert.areEqual('unchanged', round.Review_Items__r[1].Outcome__c);
        Assert.areEqual('The passport is clear - see the new scan.', round.Review_Items__r[1].Applicant_Note__c);
        Assert.isTrue(round.Review_Items__r[0].Changes_Json__c.contains('Northwind Media FZ LLC'), 'the change is stored with its before and after');

        // the portal reads the round back from the records: outcome, note and changes per item
        Map<String, Object> st = (Map<String, Object>) JSON.deserializeUntyped(OnbPortalController.getMyRequests().requests[0].stateJson);
        List<Object> rounds = (List<Object>) ((Map<String, Object>) st.get('app')).get('corrections');
        Map<String, Object> r1 = (Map<String, Object>) rounds[0];
        Assert.areEqual('resubmitted', r1.get('status'));
        Assert.areEqual('Correction 1', r1.get('label'));
        List<Object> items = (List<Object>) r1.get('items');
        Assert.areEqual('changed', ((Map<String, Object>) items[0]).get('outcome'));
        Assert.areEqual('note', ((Map<String, Object>) items[1]).get('outcome'));
        Assert.areEqual(1, ((List<Object>) ((Map<String, Object>) items[0]).get('changes')).size());
        Assert.isNull(((Map<String, Object>) st.get('app')).get('correction'), 'nothing is open after the resubmission');
    }

    @IsTest
    static void returnedItemsAreReadBackFromRecordsAndNotKeptInTheState() {
        Service_Request__c r = app('Under review', 1);
        Map<String, Object> s = (Map<String, Object>) JSON.deserializeUntyped(state(0, null));
        ((Map<String, Object>) s.get('app')).put('history', new List<Object>{
            new Map<String, Object>{ 'at' => '2026-12-01', 'who' => 'You', 'icon' => 'send', 'title' => 'Stage 1 submitted', 'text' => 'NER fee paid online' },
            new Map<String, Object>{ 'at' => '2026-12-18', 'who' => 'Authority', 'icon' => 'flag', 'title' => 'Stage 1 returned for correction · Correction 1', 'text' => '3 items', 'round' => 1, 'phase' => 'returned' }
        });
        System.runAs(OnbTestFactory.officer()) {
            OnbOfficerController.saveDecision(r.Id, 'return', JSON.serialize(s), correction(), null);
        }
        String stored = [SELECT Portal_State__c FROM Service_Request__c WHERE Id = :r.Id].Portal_State__c;
        Assert.isFalse(stored.contains('"history"'), 'the timeline is stored as records');
        Assert.isFalse(stored.contains('"corrections"'), 'the rounds are stored as records');
        Assert.areEqual(2, [SELECT COUNT() FROM Application_History__c WHERE Service_Request__c = :r.Id]);
        Application_History__c h = [SELECT Source__c, Round_No__c, Phase__c FROM Application_History__c WHERE Service_Request__c = :r.Id AND Who__c = 'Authority'];
        Assert.areEqual('Back office', h.Source__c);
        Assert.areEqual(1, h.Round_No__c);
        Assert.areEqual('returned', h.Phase__c);

        Review_Round__c round = [SELECT Round_No__c, Label__c, Stage__c, (SELECT Item_Key__c, Item_Json__c FROM Review_Items__r ORDER BY Name) FROM Review_Round__c WHERE Service_Request__c = :r.Id];
        Assert.areEqual(1, round.Round_No__c);
        Assert.areEqual('Correction 1', round.Label__c);
        Assert.areEqual('c2', round.Review_Items__r[1].Item_Key__c);
        Assert.isTrue(round.Review_Items__r[1].Item_Json__c.contains('Omar Hassan'), 'the record the item is about');

        // what the portal gets: the open correction and the timeline, rebuilt from the records
        Map<String, Object> st = (Map<String, Object>) JSON.deserializeUntyped(OnbOfficerController.getApplication(r.Id).stateJson);
        Map<String, Object> a = (Map<String, Object>) st.get('app');
        Map<String, Object> corr = (Map<String, Object>) a.get('correction');
        Assert.areEqual(3, ((List<Object>) corr.get('items')).size());
        Map<String, Object> rec = (Map<String, Object>) ((Map<String, Object>) ((List<Object>) corr.get('items'))[1]).get('record');
        Assert.areEqual('o2', rec.get('id'));
        List<Object> hist = (List<Object>) a.get('history');
        Assert.areEqual(2, hist.size());
        Assert.isNotNull(((Map<String, Object>) hist[0]).get('sfId'));
        Assert.areEqual('Stage 1 submitted', ((Map<String, Object>) hist[0]).get('title'));
    }

    @IsTest
    static void historyIsStoredOnceAndAppendOnly() {
        Service_Request__c r = app('Draft', 1);
        Id applicant = [SELECT Applicant__c FROM Service_Request__c WHERE Id = :r.Id].Applicant__c;
        OnbAccess.portalContactOverride = applicant;
        Map<String, Object> entry = new Map<String, Object>{ 'at' => '2026-12-18', 'who' => 'You', 'icon' => 'send', 'title' => 'Stage 1 submitted', 'text' => 'NER fee paid' };
        Map<String, Object> s = (Map<String, Object>) JSON.deserializeUntyped(state(0, null));
        ((Map<String, Object>) s.get('app')).put('history', new List<Object>{ entry });
        OnbPortalController.saveRequest(r.Id, null, JSON.serialize(s), null, 'Under review');
        OnbPortalController.saveRequest(r.Id, null, JSON.serialize(s), null, null); // the same entry sent again
        Assert.areEqual(1, [SELECT COUNT() FROM Application_History__c WHERE Service_Request__c = :r.Id], 'a resent entry is not stored twice');
        Assert.areEqual('Portal', [SELECT Source__c FROM Application_History__c WHERE Service_Request__c = :r.Id].Source__c);

        // an entry read back from Salesforce (sfId) is never stored again, even if its text was changed
        List<Object> back = (List<Object>) ((Map<String, Object>) ((Map<String, Object>) JSON.deserializeUntyped(
            OnbPortalController.getMyRequests().requests[0].stateJson)).get('app')).get('history');
        Map<String, Object> edited = new Map<String, Object>((Map<String, Object>) back[0]);
        edited.put('text', 'changed in the browser');
        ((Map<String, Object>) s.get('app')).put('history', new List<Object>{ edited });
        OnbPortalController.saveRequest(r.Id, null, JSON.serialize(s), null, null);
        Assert.areEqual('NER fee paid', [SELECT Text__c FROM Application_History__c WHERE Service_Request__c = :r.Id].Text__c);
    }

    @IsTest
    static void listsUploadedFilesForTheRecordPage() {
        Service_Request__c r = app('Under review', 1);
        ContentVersion cv = new ContentVersion(Title = 'Passport', PathOnClient = 'passport.jpg', VersionData = Blob.valueOf('x'), FirstPublishLocationId = r.Id);
        insert cv;
        Id cdId = [SELECT ContentDocumentId FROM ContentVersion WHERE Id = :cv.Id].ContentDocumentId;
        Application_Document__c withFile = new Application_Document__c(Service_Request__c = r.Id, Requirement_Key__c = 'passport', Stage__c = 1, Status__c = 'Extracted',
            Extracted_Json__c = JSON.serialize(new Map<String, Object>{ 'kind' => 'passport', 'fileName' => 'passport.jpg', 'contentDocumentId' => cdId }));
        Application_Document__c noFile = new Application_Document__c(Service_Request__c = r.Id, Requirement_Key__c = 'lease', Stage__c = 2, Status__c = 'Uploaded');
        insert new List<Application_Document__c>{ withFile, noFile };

        List<OnbOfficerController.DocumentFile> files = OnbOfficerController.getDocumentFiles(r.Id);
        Assert.areEqual(1, files.size(), 'only documents with a stored file are listed');
        Assert.areEqual(String.valueOf(withFile.Id), files[0].documentId);
        Assert.areEqual(String.valueOf(cdId), files[0].contentDocumentId);
        Assert.areEqual('passport.jpg', files[0].fileName);
    }
}

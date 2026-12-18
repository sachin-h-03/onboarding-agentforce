/**
 * Tests of the AI help: document reading (P4), returned-item explanations (P6), officer summary (I1) and
 * consistency checks (I2). The model is never called: OnbAi.mocks gives each template's answer.
 */
@IsTest
private class OnbAiTest {
    private static final String PASSPORT_OK = '```json\n{"documentType":"Passport","matchesExpected":true,"readable":true,'
        + '"fields":{"lastName":{"value":"SHARMA","confidence":0.98},"firstName":{"value":"PRIYA","confidence":0.97},'
        + '"dob":{"value":"1988-11-23","confidence":0.95},"passport":{"value":"Z4821937","confidence":0.99},'
        + '"passportExpiry":{"value":"2031-08-14","confidence":0.6}},"issues":[]}\n```';

    private static Map<String, Object> sampleData() {
        return (Map<String, Object>) JSON.deserializeUntyped(
            '{"name1En":"Falcon Trading","name2En":"Falcon Trading LLC","activities":["Trading"],"mainActivity":"Consulting",'
            + '"officers":[{"id":"o1","name":"Ghost Person","roles":["Director","Shareholder"],"passport":"P1"},'
            + '{"id":"o2","name":"Other Person","roles":["Secretary"],"passport":"P1"}],'
            + '"ownership":{"rows":['
            + '{"id":"C1","kind":"company","name":"Falcon Trading","parentId":null,"share":100,"d":{}},'
            + '{"id":"S1","kind":"individual","name":"Priya Sharma","parentId":"C1","share":60,"d":{"firstName":"Priya","lastName":"Sharma","passport":"Z4821937","passportExpiry":"2020-01-01","pep":"Yes"}},'
            + '{"id":"S2","kind":"corporate","name":"Holdco Ltd","parentId":"C1","share":30,"d":{"corporateName":"Holdco Ltd"}},'
            + '{"id":"S2a","kind":"individual","name":"Ann Lee","parentId":"S2","share":50,"d":{"firstName":"Ann","lastName":"Lee"}}]}}'
        );
    }

    /* ------------------------------------------------------------------ P4 reading */

    @IsTest
    static void readerChecksExpiryNameAndConfidence() {
        OnbDocumentReader.Profile p = OnbDocumentReader.PROFILES.get('passport');
        Map<String, Object> answer = OnbAi.parse(PASSPORT_OK.replace('2031-08-14', '2024-02-10'));
        Map<String, Object> res = OnbDocumentReader.evaluate(p, answer, new Map<String, Object>{ 'expectedName' => 'John Smith' }, new Map<String, Object>(), Date.newInstance(2026, 12, 18));
        Set<String> codes = new Set<String>();
        for (Object o : (List<Object>) res.get('checks')) {
            codes.add(String.valueOf(((Map<String, Object>) o).get('code')));
        }
        Assert.isTrue(codes.contains('EXPIRED'), 'expired passport is flagged: ' + codes);
        Assert.isTrue(codes.contains('NAME_MISMATCH'), 'name differs from the owner typed: ' + codes);
        Assert.isTrue(codes.contains('LOW_CONFIDENCE'), 'a value read with 0.6 confidence is flagged: ' + codes);
        Assert.areEqual(60, res.get('minConfidence'));
    }

    @IsTest
    static void readerAcceptsMatchingLeaseAndFlagsOldCertificate() {
        Map<String, Object> data = (Map<String, Object>) JSON.deserializeUntyped('{"name1En":"Falcon Trading FZ-LLC","ownership":{"rows":[{"id":"S1","kind":"corporate","name":"Holdco Ltd","parentId":"C1","share":100,"d":{"corporateName":"Holdco Ltd"}}]}}');
        Map<String, Object> lease = OnbDocumentReader.evaluate(OnbDocumentReader.PROFILES.get('lease'),
            OnbAi.parse('{"readable":true,"matchesExpected":true,"fields":{"tenantName":{"value":"FALCON TRADING","confidence":0.9},"endDate":{"value":"2030-01-01","confidence":0.9},"signed":{"value":"yes","confidence":0.9}}}'),
            new Map<String, Object>(), data, Date.newInstance(2026, 12, 18));
        Assert.areEqual(0, ((List<Object>) lease.get('checks')).size(), 'a current lease in the company name passes: ' + lease.get('checks'));

        Map<String, Object> gs = OnbDocumentReader.evaluate(OnbDocumentReader.PROFILES.get('goodStanding'),
            OnbAi.parse('{"fields":{"companyName":{"value":"Unknown Corp","confidence":0.9},"issueDate":{"value":"2026-01-01","confidence":0.9}}}'),
            new Map<String, Object>(), data, Date.newInstance(2026, 12, 18));
        String checks = JSON.serialize(gs.get('checks'));
        Assert.isTrue(checks.contains('TOO_OLD') && checks.contains('NAME_MISMATCH'), checks);
    }

    @IsTest
    static void portalApplicantUploadsAndDocumentIsRead() {
        Contact c = OnbTestFactory.contact('Reader');
        Service_Request__c r = OnbTestFactory.request(c.Id, 'Draft', sampleData());
        OnbAccess.portalContactOverride = c.Id;
        OnbAi.mocks.put(OnbAi.READ_DOCUMENT, PASSPORT_OK);

        Test.startTest();
        Id docId = OnbPortalAiController.submitForReading(r.Id, 'passport', 'passport.jpg', EncodingUtil.base64Encode(Blob.valueOf('img')), 'Priya Sharma');
        Assert.isFalse(OnbPortalAiController.getReadResult(docId).done, 'not read yet');
        Test.getEventBus().deliver(); // DocumentUploaded -> OnbAiJob queued
        Test.stopTest(); // the job runs

        OnbPortalAiController.ReadResult res = OnbPortalAiController.getReadResult(docId);
        Assert.isTrue(res.done);
        Assert.areEqual('Extracted', res.status);
        Map<String, Object> parsed = (Map<String, Object>) JSON.deserializeUntyped(res.resultJson);
        Assert.areEqual('SHARMA', OnbDocumentReader.value((Map<String, Object>) parsed.get('fields'), 'lastName'));
        Assert.areEqual(1, [SELECT COUNT() FROM ContentDocumentLink WHERE LinkedEntityId = :r.Id], 'the file is kept on the application');
    }

    /** As a real Customer Community user: the file can be kept on a request the user has no sharing access to. */
    @IsTest
    static void realPortalUserCanUploadForReading() {
        List<User> users = [SELECT Id, ContactId FROM User WHERE Profile.Name = 'Onboarding Applicant' AND IsActive = TRUE AND ContactId != NULL LIMIT 1];
        if (users.isEmpty()) {
            return; // org without a portal user
        }
        Service_Request__c r = OnbTestFactory.request(users[0].ContactId, 'Draft', null);
        List<Network> nets = [SELECT Id FROM Network WHERE Name LIKE 'Customer%Onboarding%' LIMIT 1];
        OnbPortalAiController.testNetworkId = nets.isEmpty() ? null : nets[0].Id;
        Id docId;
        System.runAs(users[0]) {
            docId = OnbPortalAiController.submitForReading(r.Id, 'passport', 'passport.jpg', EncodingUtil.base64Encode(Blob.valueOf('img')), '');
            Assert.isFalse(OnbPortalAiController.getReadResult(docId).done);
        }
        Assert.areEqual(1, [SELECT COUNT() FROM ContentDocumentLink WHERE LinkedEntityId = :r.Id]);
    }

    @IsTest
    static void portalRefusesOtherApplicantsAndBadFiles() {
        Contact c = OnbTestFactory.contact('Owner');
        Contact other = OnbTestFactory.contact('Other');
        Service_Request__c r = OnbTestFactory.request(c.Id, 'Draft', null);
        OnbAccess.portalContactOverride = other.Id;
        try {
            OnbPortalAiController.submitForReading(r.Id, 'passport', 'p.jpg', 'aW1n', '');
            Assert.fail('another applicant must not upload to this request');
        } catch (AuraHandledException e) {
            Assert.isNotNull(e.getMessage());
        }
        OnbAccess.portalContactOverride = c.Id;
        try {
            OnbPortalAiController.submitForReading(r.Id, 'passport', 'p.exe', 'aW1n', '');
            Assert.fail('only PDF, JPG and PNG are accepted');
        } catch (AuraHandledException e) {
            Assert.isNotNull(e.getMessage());
        }
        try {
            OnbPortalAiController.submitForReading(r.Id, 'bankStatement', 'p.pdf', 'aW1n', '');
            Assert.fail('only known kinds are read');
        } catch (AuraHandledException e) {
            Assert.isNotNull(e.getMessage());
        }
    }

    /* ------------------------------------------------------------------ P6 explanations */

    @IsTest
    static void returnedItemIsExplainedAndShownToTheApplicant() {
        Contact c = OnbTestFactory.contact('Explain');
        Service_Request__c r = OnbTestFactory.request(c.Id, 'Returned for correction', new Map<String, Object>{ 'contactMobile' => '123' });
        Review_Round__c rr = new Review_Round__c(Service_Request__c = r.Id, Round_No__c = 1, Stage__c = 1, Round_Type__c = 'correction', Status__c = 'open', Label__c = 'Correction 1');
        insert rr;
        Review_Item__c it = new Review_Item__c(Review_Round__c = rr.Id, Item_Key__c = 'c1', Step_Key__c = 'company', Scope__c = 'fields', Title__c = 'Contact mobile',
            Comment__c = 'Wrong format', Outcome__c = 'open', Item_Json__c = '{"id":"c1","fields":["contactMobile"],"docs":[]}');
        insert it;
        OnbAccess.portalContactOverride = c.Id;

        OnbPortalAiController.Explanation before = OnbPortalAiController.explainReturnItem(r.Id, 'c1', 'en', true);
        Assert.areEqual('pending', before.status);

        OnbAi.mocks.put(OnbAi.EXPLAIN_ITEM, '{"summary":"The mobile number is in the wrong format.","steps":["Enter it with the country code.","Resubmit."]}');
        Test.startTest();
        Test.getEventBus().deliver(); // ExplainRequested -> OnbAiJob
        Test.stopTest();

        OnbPortalAiController.Explanation after = OnbPortalAiController.explainReturnItem(r.Id, 'c1', 'en', false);
        Assert.areEqual('ready', after.status);
        Assert.areEqual(2, after.steps.size());
        Assert.areEqual('unavailable', OnbPortalAiController.explainReturnItem(r.Id, 'zz', 'en', false).status);
        Assert.isTrue(OnbReturnExplainer.submitted(it, new Map<String, Object>{ 'contactMobile' => '123' }).contains('123'));
    }

    /* ------------------------------------------------------------------ I1 / I2 officer copilot */

    @IsTest
    static void officerRunsChecksDecidesAndSummarises() {
        User officer = OnbTestFactory.officer();
        Service_Request__c r;
        System.runAs(officer) {
            r = OnbTestFactory.request(null, 'Under review', sampleData());
        }
        OnbAi.mocks.put(OnbAi.CONSISTENCY_REVIEW, '{"findings":[{"title":"Activities do not fit the name","severity":"Critical","explanation":"x","evidence":"y"}]}');
        OnbAi.mocks.put(OnbAi.OFFICER_SUMMARY, '{"headline":"An FZ-LLC for trading.","facts":[{"label":"Legal form","value":"FZ-LLC"}],"ownership":"Priya Sharma owns 60%.","sinceLastReturn":[],"attention":["PEP"]}');

        System.runAs(officer) {
            Test.startTest();
            OnbOfficerAiController.Copilot c = OnbOfficerAiController.runChecks(r.Id);
            Map<String, OnbOfficerAiController.FindingRow> byCode = new Map<String, OnbOfficerAiController.FindingRow>();
            for (OnbOfficerAiController.FindingRow f : c.findings) {
                byCode.put(f.key.substringBefore(':'), f);
            }
            for (String code : new List<String>{ 'OWN_TOTAL', 'OWNER_PEP', 'PASSPORT_EXPIRED', 'DUP_PASSPORT', 'OFFICER_NOT_OWNER', 'GM_MISSING', 'MAIN_ACTIVITY', 'NAMES_SAME', 'AI' }) {
                Assert.isTrue(byCode.containsKey(code), code + ' expected in ' + byCode.keySet());
            }
            Assert.areEqual('Info', byCode.get('AI').severity, 'AI observations are never Critical');
            Assert.areEqual('AI', byCode.get('AI').source);
            Assert.isNotNull(c.checksAt);

            // the officer decides; the decision survives a re-run
            OnbOfficerAiController.decideFinding(byCode.get('OWNER_PEP').id, 'Return to applicant');
            c = OnbOfficerAiController.runChecks(r.Id);
            Integer decided = 0;
            for (OnbOfficerAiController.FindingRow f : c.findings) {
                if (f.key.startsWith('OWNER_PEP')) {
                    Assert.areEqual('Return to applicant', f.decision);
                    decided++;
                }
            }
            Assert.areEqual(1, decided);

            c = OnbOfficerAiController.generateSummary(r.Id);
            Assert.isTrue(c.summaryJson.contains('FZ-LLC'));
            Assert.isFalse(c.summaryStale);
            Test.stopTest();
        }
        // a change to the application makes the summary out of date; the request itself was not modified by the copilot
        Map<String, Object> d = sampleData();
        d.put('mainActivity', 'Trading');
        update new Service_Request__c(Id = r.Id, Application_Data__c = JSON.serialize(d));
        System.runAs(officer) {
            Assert.isTrue(OnbOfficerAiController.getCopilot(r.Id).summaryStale);
        }
    }

    @IsTest
    static void copilotIsForAuthorityStaffOnly() {
        Contact c = OnbTestFactory.contact('Applicant');
        Service_Request__c r = OnbTestFactory.request(c.Id, 'Under review', null);
        OnbAccess.portalContactOverride = c.Id;
        try {
            OnbOfficerAiController.getCopilot(r.Id);
            Assert.fail('applicants cannot open the copilot');
        } catch (AuraHandledException e) {
            Assert.isNotNull(e.getMessage());
        }
    }

    @IsTest
    static void aiFailureStillRunsRuleChecks() {
        Service_Request__c r = OnbTestFactory.request(null, 'Under review', sampleData());
        // no mock for the AI review: it fails, the rules still run and the officer is told
        OnbOfficerAiController.Copilot c = OnbOfficerAiController.runChecks(r.Id);
        Assert.isNotNull(c.checksNote);
        Assert.isFalse(c.findings.isEmpty());
    }

    @IsTest
    static void parseHandlesFencesAndRejectsJunk() {
        Assert.areEqual('x', OnbAi.parse('Sure!\n```json\n{"a":"x"}\n```').get('a'));
        try {
            OnbAi.parse('no json here');
            Assert.fail('junk is rejected');
        } catch (OnbException e) {
            Assert.isNotNull(e.getMessage());
        }
        Assert.isTrue(OnbDocumentReader.sameName('Falcon Trading FZ-LLC', 'FALCON TRADING'));
        Assert.isFalse(OnbDocumentReader.sameName('Falcon Trading', 'Eagle Logistics'));
        Assert.areEqual('10 Feb 2024', OnbAi.fmt(Date.newInstance(2024, 2, 10)));
    }
}

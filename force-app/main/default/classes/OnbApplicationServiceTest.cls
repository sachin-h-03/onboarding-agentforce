@IsTest
private class OnbApplicationServiceTest {
    static OnbApplicationService.UpdateInput upd(Id contactId, Id appId, Map<String, Object> changes) {
        OnbApplicationService.UpdateInput i = new OnbApplicationService.UpdateInput();
        i.contactId = contactId;
        i.applicationId = appId;
        i.changes = changes;
        i.confirmed = true;
        i.sessionId = 'sess-1';
        return i;
    }

    static OnbApplicationService.DraftInput draft(Id contactId, Map<String, String> answers, Boolean confirmed) {
        OnbApplicationService.DraftInput d = new OnbApplicationService.DraftInput();
        d.contactId = contactId;
        d.answers = answers;
        d.companyName = 'Falcon Media';
        d.confirmed = confirmed;
        return d;
    }

    static Map<String, OnbApplicationService.FieldOutcome> byField(List<OnbApplicationService.FieldOutcome> rows) {
        Map<String, OnbApplicationService.FieldOutcome> out = new Map<String, OnbApplicationService.FieldOutcome>();
        for (OnbApplicationService.FieldOutcome f : rows) {
            out.put(f.field, f);
        }
        return out;
    }

    /* ---------------- create a draft */

    @IsTest
    static void createsDraftWithAccountAuditAndData() {
        System.runAs(OnbTestFactory.officer()) {
            Contact c = OnbTestFactory.contact('Applicant');
            Test.startTest();
            OnbApplicationService.DraftResult res = OnbApplicationService.createDrafts(
                new List<OnbApplicationService.DraftInput>{ draft(c.Id, OnbTestFactory.FZLLC_ANSWERS, true) }
            )[0];
            Test.stopTest();

            Assert.isTrue(res.success, res.message);
            Service_Request__c sr = [SELECT Status__c, Entity_Type__c, Applicant__c, Account__r.Name, Name FROM Service_Request__c WHERE Id = :res.applicationId];
            Assert.areEqual('Draft', sr.Status__c);
            Assert.areEqual('fzllc', sr.Entity_Type__c);
            Assert.areEqual('Falcon Media', sr.Account__r.Name);
            Assert.areEqual(sr.Name, res.requestNumber);
            Assert.isNotNull(OnbTestFactory.data(sr.Id).get('legalEntity'));
            Assert.areEqual(1, [SELECT COUNT() FROM Agent_Action_Audit__c WHERE Service_Request__c = :sr.Id AND Outcome__c = 'Success']);
        }
    }

    @IsTest
    static void completesADraftStartedInThePortal() {
        // started in the portal, so owned by someone other than the agent user: no set-up answers, some details given
        Contact c = OnbTestFactory.contact('Applicant');
        Service_Request__c started = new Service_Request__c(
            Service_Code__c = OnbApplicationService.SERVICE_CODE,
            Status__c = 'Draft',
            Applicant__c = c.Id,
            Name_Approval_Status__c = 'None',
            Application_Data__c = '{"contactEmail":"me@example.com"}'
        );
        insert started;

        OnbApplicationService.DraftResult res;
        OnbApplicationService.DraftResult second;
        System.runAs(OnbTestFactory.agentUser()) {
            res = OnbApplicationService.createDrafts(
                new List<OnbApplicationService.DraftInput>{ draft(c.Id, OnbTestFactory.FZLLC_ANSWERS, true) }
            )[0];
            // a second request is refused: the applicant already has an open application (one at a time)
            second = OnbApplicationService.createDrafts(
                new List<OnbApplicationService.DraftInput>{ draft(c.Id, OnbTestFactory.FZLLC_ANSWERS, true) }
            )[0];
        }

        Assert.isTrue(res.success, res.message);
        Assert.areEqual(started.Id, res.applicationId, 'the portal draft is completed, not a new one created');
        Service_Request__c r = [
            SELECT Name, Entity_Type__c, Holders__c, Facility__c, Regulated__c, Application_Data__c
            FROM Service_Request__c
            WHERE Id = :started.Id
        ];
        Assert.areEqual(r.Name, res.requestNumber);
        Assert.areEqual('fzllc', r.Entity_Type__c);
        Assert.areEqual('individuals', r.Holders__c);
        Assert.areEqual('office', r.Facility__c);
        Assert.areEqual('no', r.Regulated__c);
        Map<String, Object> data = OnbData.read(r.Application_Data__c);
        Assert.areEqual('me@example.com', data.get('contactEmail'), 'details given in the portal are kept');
        Assert.areEqual('fzllc', data.get('entity'));
        Assert.isNotNull(data.get('legalEntity'));

        Assert.isFalse(second.success, 'a second application must be refused while one is open');
        Assert.isTrue(second.message.contains(r.Name), second.message);
        Assert.areEqual(1, [SELECT COUNT() FROM Service_Request__c WHERE Applicant__c = :c.Id]);
    }

    @IsTest
    static void statusCarriesItsStage() {
        Assert.areEqual('Stage 1 · Under review', OnbApplicationService.stageStatus('Under review', 1));
        Assert.areEqual('Stage 2 · Returned for correction', OnbApplicationService.stageStatus('Returned for correction', 2));
        Assert.areEqual('Stage 1 · Draft', OnbApplicationService.stageStatus('Draft', null));
        Assert.areEqual('Licence issued', OnbApplicationService.stageStatus('Licence issued', 2));
    }

    @IsTest
    static void oneApplicationAtATime() {
        System.runAs(OnbTestFactory.officer()) {
            Contact c = OnbTestFactory.contact('Applicant');
            Service_Request__c open = OnbTestFactory.request(c.Id, 'Under review', null);
            String srNo = [SELECT Name FROM Service_Request__c WHERE Id = :open.Id].Name;
            // two in one call, and one while an application is open: all refused
            List<OnbApplicationService.DraftResult> res = OnbApplicationService.createDrafts(
                new List<OnbApplicationService.DraftInput>{ draft(c.Id, OnbTestFactory.FZLLC_ANSWERS, true), draft(c.Id, OnbTestFactory.FZLLC_ANSWERS, true) }
            );
            Assert.isFalse(res[0].success);
            Assert.isTrue(res[0].message.contains(srNo), res[0].message);
            Assert.isFalse(res[1].success);
            Assert.areEqual(1, [SELECT COUNT() FROM Service_Request__c WHERE Applicant__c = :c.Id]);

            // once it is cancelled, one new application can be started - and only one
            update new Service_Request__c(Id = open.Id, Status__c = 'Cancelled');
            res = OnbApplicationService.createDrafts(
                new List<OnbApplicationService.DraftInput>{ draft(c.Id, OnbTestFactory.FZLLC_ANSWERS, true), draft(c.Id, OnbTestFactory.FZLLC_ANSWERS, true) }
            );
            Assert.isTrue(res[0].success, res[0].message);
            Assert.isFalse(res[1].success);
            Assert.areEqual(2, [SELECT COUNT() FROM Service_Request__c WHERE Applicant__c = :c.Id]);
        }
    }

    @IsTest
    static void refusesIncompleteOrUnconfirmedOrUnknownContact() {
        System.runAs(OnbTestFactory.officer()) {
            Contact c = OnbTestFactory.contact('Applicant');
            Map<String, String> partial = new Map<String, String>{ 'entity' => 'fzllc' };
            List<OnbApplicationService.DraftResult> res = OnbApplicationService.createDrafts(
                new List<OnbApplicationService.DraftInput>{
                    draft(c.Id, partial, true),
                    draft(c.Id, OnbTestFactory.FZLLC_ANSWERS, false),
                    draft(null, OnbTestFactory.FZLLC_ANSWERS, true)
                }
            );
            Assert.isFalse(res[0].success);
            Assert.isTrue(res[0].message.startsWith('Answer the remaining setup questions'), res[0].message);
            Assert.isFalse(res[1].success);
            Assert.isTrue(res[1].message.contains('not confirmed'));
            Assert.isFalse(res[2].success);
            Assert.areEqual(0, [SELECT COUNT() FROM Service_Request__c]);
            Assert.areEqual(1, [SELECT COUNT() FROM Agent_Action_Audit__c WHERE Outcome__c = 'Rejected']);
        }
    }

    @IsTest
    static void createsDraftsInBulk() {
        System.runAs(OnbTestFactory.officer()) {
            // one application per applicant: 200 applicants, one draft each
            List<Contact> contacts = new List<Contact>();
            for (Integer i = 0; i < 200; i++) {
                contacts.add(new Contact(FirstName = 'Test', LastName = 'Applicant' + i));
            }
            insert contacts;
            List<OnbApplicationService.DraftInput> inputs = new List<OnbApplicationService.DraftInput>();
            for (Contact c : contacts) {
                inputs.add(draft(c.Id, OnbTestFactory.FZLLC_ANSWERS, true));
            }
            Test.startTest();
            List<OnbApplicationService.DraftResult> res = OnbApplicationService.createDrafts(inputs);
            Test.stopTest();
            for (OnbApplicationService.DraftResult r : res) {
                Assert.isTrue(r.success, r.message);
            }
            Assert.areEqual(200, [SELECT COUNT() FROM Service_Request__c WHERE Applicant__c IN :contacts]);
        }
    }

    @IsTest
    static void userWithoutObjectAccessCannotCreate() {
        Contact c = OnbTestFactory.contact('Applicant');
        User u = OnbTestFactory.standardUser();
        Boolean refused = false;
        System.runAs(u) {
            try {
                OnbApplicationService.createDrafts(new List<OnbApplicationService.DraftInput>{ draft(c.Id, OnbTestFactory.FZLLC_ANSWERS, true) });
            } catch (OnbException e) {
                refused = e.getMessage().contains('Missing permission') || e.getMessage().contains('could not be saved');
            }
        }
        Assert.isTrue(refused, 'save must fail without object permissions');
        Assert.areEqual(0, [SELECT COUNT() FROM Account WHERE Name = 'Falcon Media'], 'account rolled back');
    }

    @IsTest
    static void agentCannotWriteFieldsOutsideItsPermissionSet() {
        Contact c = OnbTestFactory.contact('Applicant');
        Service_Request__c sr = OnbTestFactory.request(c.Id, 'Draft', null);
        String message;
        System.runAs(OnbTestFactory.agentUser()) {
            OnbDml.updateChecked(new List<Service_Request__c>()); // nothing to do
            try {
                OnbDml.updateChecked(new List<Service_Request__c>{ new Service_Request__c(Id = sr.Id, Readiness_Percent__c = 50) });
            } catch (OnbException e) {
                message = e.getMessage();
            }
        }
        Assert.isNotNull(message, 'the agent user may not edit Readiness_Percent__c');
        Assert.isTrue(message.contains('Readiness_Percent__c'), message);
        Assert.isNull([SELECT Readiness_Percent__c FROM Service_Request__c WHERE Id = :sr.Id].Readiness_Percent__c);
    }

    /* ---------------- update answers */

    @IsTest
    static void updatesDraftAndReportsRejections() {
        System.runAs(OnbTestFactory.officer()) {
            Contact c = OnbTestFactory.contact('Applicant');
            Service_Request__c sr = OnbTestFactory.request(c.Id, 'Draft', new Map<String, Object>{ 'contactEmail' => 'old@x.ae' });
            Test.startTest();
            OnbApplicationService.UpdateResult res = OnbApplicationService.updateFields(
                new List<OnbApplicationService.UpdateInput>{
                    upd(
                        c.Id,
                        sr.Id,
                        new Map<String, Object>{
                            'name1En' => 'Falcon Media',
                            'contactEmail' => 'new@falcon.ae',
                            'smsUpdates' => 'yes',
                            'contactMobile' => 'call me',
                            'legalEntity' => 'Something else',
                            'branchName' => 'Not for FZ-LLC',
                            'favouriteColour' => 'blue'
                        }
                    )
                }
            )[0];
            Test.stopTest();

            Assert.isTrue(res.success);
            Map<String, OnbApplicationService.FieldOutcome> applied = byField(res.applied);
            Map<String, OnbApplicationService.FieldOutcome> rejected = byField(res.rejected);
            Assert.areEqual(new Set<String>{ 'name1En', 'contactEmail', 'smsUpdates' }, applied.keySet());
            Assert.areEqual('old@x.ae', applied.get('contactEmail').oldValue);
            Assert.areEqual(new Set<String>{ 'contactMobile', 'legalEntity', 'branchName', 'favouriteColour' }, rejected.keySet());
            Assert.isNotNull(res.readiness);

            Map<String, Object> data = OnbTestFactory.data(sr.Id);
            Assert.areEqual('new@falcon.ae', data.get('contactEmail'));
            Assert.areEqual(true, data.get('smsUpdates'));
            Assert.isFalse(data.containsKey('legalEntity'));
            Agent_Action_Audit__c audit = [SELECT Before__c, After__c, Session_Id__c FROM Agent_Action_Audit__c WHERE Service_Request__c = :sr.Id];
            Assert.isTrue(audit.Before__c.contains('old@x.ae'));
            Assert.isTrue(audit.After__c.contains('new@falcon.ae'));
            Assert.areEqual('sess-1', audit.Session_Id__c);
        }
    }

    @IsTest
    static void changesSetupAnswersOnADraftOnly() {
        System.runAs(OnbTestFactory.officer()) {
            Contact c = OnbTestFactory.contact('Applicant');
            Service_Request__c sr = OnbTestFactory.request(c.Id, 'Draft', new Map<String, Object>{ 'entity' => 'fzllc', 'facility' => 'office' });
            Service_Request__c sent = OnbTestFactory.request(c.Id, 'Under review', null);
            Test.startTest();
            List<OnbApplicationService.UpdateResult> res = OnbApplicationService.updateFields(
                new List<OnbApplicationService.UpdateInput>{
                    upd(c.Id, sr.Id, new Map<String, Object>{ 'facility' => 'flexi', 'regulated' => 'maybe', 'name1En' => 'Falcon Media' }),
                    upd(c.Id, sent.Id, new Map<String, Object>{ 'facility' => 'flexi' })
                }
            );
            Test.stopTest();

            Map<String, OnbApplicationService.FieldOutcome> applied = byField(res[0].applied);
            Map<String, OnbApplicationService.FieldOutcome> rejected = byField(res[0].rejected);
            Assert.areEqual(new Set<String>{ 'facility', 'name1En' }, applied.keySet(), String.valueOf(res[0].rejected));
            Assert.areEqual('office', applied.get('facility').oldValue);
            Assert.isTrue(rejected.containsKey('regulated'));
            Service_Request__c after = [SELECT Facility__c, Regulated__c, Entity_Type__c FROM Service_Request__c WHERE Id = :sr.Id];
            Assert.areEqual('flexi', after.Facility__c);
            Assert.areEqual('no', after.Regulated__c, 'a rejected answer keeps the stored one');
            Assert.areEqual('fzllc', after.Entity_Type__c);
            Map<String, Object> data = OnbTestFactory.data(sr.Id);
            Assert.areEqual('flexi', data.get('facility'));
            Assert.areEqual('Falcon Media', data.get('name1En'));
            Assert.isNotNull(data.get('legalEntity'));

            Assert.isFalse(res[1].success);
            Assert.isTrue(byField(res[1].rejected).containsKey('facility'));
            Assert.areEqual('office', [SELECT Facility__c FROM Service_Request__c WHERE Id = :sent.Id].Facility__c);
        }
    }

    @IsTest
    static void splitsTheCountryCodeOfAMobile() {
        Map<String, List<String>> cases = new Map<String, List<String>>{
            '+971501234567' => new List<String>{ '+971', '501234567' },
            '00966 55 123 4567' => new List<String>{ '+966', '551234567' },
            '+1 (415) 555-0100' => new List<String>{ '+1', '4155550100' },
            '050 123 4567' => new List<String>{ null, '0501234567' }
        };
        for (String given : cases.keySet()) {
            Map<String, Object> data = new Map<String, Object>{ 'contactMobile' => given };
            OnbApplicationService.splitDialCode(data, new Map<String, Object>(), new Map<String, Object>());
            Assert.areEqual(cases.get(given)[0], data.get('contactDial'), given);
            Assert.areEqual(cases.get(given)[1], data.get('contactMobile'), given);
        }
    }

    @IsTest
    static void namesLockedOnceSubmittedForApproval() {
        System.runAs(OnbTestFactory.officer()) {
            Contact c = OnbTestFactory.contact('Applicant');
            Service_Request__c sr = OnbTestFactory.request(c.Id, 'Draft', null);
            sr.Name_Approval_Status__c = 'Submitted';
            update sr;
            OnbApplicationService.UpdateResult res = OnbApplicationService.updateFields(
                new List<OnbApplicationService.UpdateInput>{ upd(c.Id, sr.Id, new Map<String, Object>{ 'name1En' => 'New Name' }) }
            )[0];
            Assert.isFalse(res.success);
            Assert.isTrue(res.rejected[0].reason.contains('locked'));
        }
    }

    @IsTest
    static void otherContactGetsNotFoundAndNothingChanges() {
        System.runAs(OnbTestFactory.officer()) {
            Contact owner = OnbTestFactory.contact('Owner');
            Contact stranger = OnbTestFactory.contact('Stranger');
            Service_Request__c sr = OnbTestFactory.request(owner.Id, 'Draft', null);
            OnbApplicationService.UpdateResult res = OnbApplicationService.updateFields(
                new List<OnbApplicationService.UpdateInput>{ upd(stranger.Id, sr.Id, new Map<String, Object>{ 'name1En' => 'Hijack' }) }
            )[0];
            Assert.isFalse(res.success);
            Assert.areEqual(OnbAccess.NOT_FOUND, res.message);
            Assert.isNull(res.readiness, 'no information about records the contact cannot access');
            Assert.isFalse(OnbTestFactory.data(sr.Id).containsKey('name1En'));
        }
    }

    @IsTest
    static void partyNeedsPortalAccess() {
        System.runAs(OnbTestFactory.officer()) {
            Contact owner = OnbTestFactory.contact('Owner');
            Contact withAccess = OnbTestFactory.contact('Director');
            Contact withoutAccess = OnbTestFactory.contact('Secretary');
            Service_Request__c sr = OnbTestFactory.request(owner.Id, 'Draft', null);
            OnbTestFactory.party(sr.Id, withAccess.Id, true);
            OnbTestFactory.party(sr.Id, withoutAccess.Id, false);
            List<OnbApplicationService.UpdateResult> res = OnbApplicationService.updateFields(
                new List<OnbApplicationService.UpdateInput>{
                    upd(withAccess.Id, sr.Id, new Map<String, Object>{ 'name1En' => 'Falcon' }),
                    upd(withoutAccess.Id, sr.Id, new Map<String, Object>{ 'name2En' => 'Hawk' })
                }
            );
            Assert.isTrue(res[0].success, res[0].message);
            Assert.areEqual(OnbAccess.NOT_FOUND, res[1].message);
        }
    }

    @IsTest
    static void unconfirmedChangeIsRefusedAndAudited() {
        System.runAs(OnbTestFactory.officer()) {
            Contact c = OnbTestFactory.contact('Applicant');
            Service_Request__c sr = OnbTestFactory.request(c.Id, 'Draft', null);
            OnbApplicationService.UpdateInput inp = upd(c.Id, sr.Id, new Map<String, Object>{ 'name1En' => 'Falcon' });
            inp.confirmed = false;
            OnbApplicationService.UpdateResult res = OnbApplicationService.updateFields(new List<OnbApplicationService.UpdateInput>{ inp })[0];
            Assert.isFalse(res.success);
            Assert.areEqual(1, [SELECT COUNT() FROM Agent_Action_Audit__c WHERE Outcome__c = 'Rejected']);
        }
    }

    @IsTest
    static void returnedApplicationOnlyOpensReturnedItems() {
        System.runAs(OnbTestFactory.officer()) {
            Contact c = OnbTestFactory.contact('Applicant');
            Service_Request__c sr = OnbTestFactory.request(c.Id, 'Returned for correction', null);
            OnbTestFactory.openRound(sr.Id, new List<List<String>>{ new List<String>{ 'fields', 'initial', 'contactEmail, website' } });
            OnbApplicationService.UpdateResult res = OnbApplicationService.updateFields(
                new List<OnbApplicationService.UpdateInput>{
                    upd(c.Id, sr.Id, new Map<String, Object>{ 'contactEmail' => 'fixed@falcon.ae', 'zone' => 'anything' })
                }
            )[0];
            Assert.areEqual(new Set<String>{ 'contactEmail' }, byField(res.applied).keySet());
            Assert.isTrue(byField(res.rejected).get('zone').reason.startsWith('Only the items'));
        }
    }

    @IsTest
    static void returnedStepOpensAllItsFields() {
        System.runAs(OnbTestFactory.officer()) {
            Contact c = OnbTestFactory.contact('Applicant');
            Service_Request__c sr = OnbTestFactory.request(c.Id, 'Returned for correction', null);
            OnbTestFactory.openRound(sr.Id, new List<List<String>>{ new List<String>{ 'step', 'initial', null } });
            OnbApplicationService.UpdateResult res = OnbApplicationService.updateFields(
                new List<OnbApplicationService.UpdateInput>{ upd(c.Id, sr.Id, new Map<String, Object>{ 'website' => 'falcon.ae' }) }
            )[0];
            Assert.isTrue(res.success, String.valueOf(res.rejected));
        }
    }

    @IsTest
    static void submittedApplicationIsReadOnly() {
        System.runAs(OnbTestFactory.officer()) {
            Contact c = OnbTestFactory.contact('Applicant');
            Service_Request__c sr = OnbTestFactory.request(c.Id, 'Under review', null);
            OnbApplicationService.UpdateResult res = OnbApplicationService.updateFields(
                new List<OnbApplicationService.UpdateInput>{ upd(c.Id, sr.Id, new Map<String, Object>{ 'website' => 'falcon.ae' }) }
            )[0];
            Assert.isFalse(res.success);
            Assert.isTrue(res.rejected[0].reason.contains('with the Authority'));
        }
    }

    @IsTest
    static void updatesInBulk() {
        System.runAs(OnbTestFactory.officer()) {
            Contact c = OnbTestFactory.contact('Applicant');
            List<Service_Request__c> rows = OnbTestFactory.requests(c.Id, 'Draft', null, 200);
            List<OnbApplicationService.UpdateInput> inputs = new List<OnbApplicationService.UpdateInput>();
            for (Service_Request__c r : rows) {
                inputs.add(upd(c.Id, r.Id, new Map<String, Object>{ 'website' => 'falcon.ae' }));
            }
            Test.startTest();
            List<OnbApplicationService.UpdateResult> res = OnbApplicationService.updateFields(inputs);
            Test.stopTest();
            for (OnbApplicationService.UpdateResult r : res) {
                Assert.isTrue(r.success, r.message);
            }
        }
    }

    /* ---------------- list */

    @IsTest
    static void listsOnlyTopLevelApplicationsOfTheContact() {
        System.runAs(OnbTestFactory.officer()) {
            Contact c = OnbTestFactory.contact('Applicant');
            Contact other = OnbTestFactory.contact('Other');
            Service_Request__c mine = OnbTestFactory.request(c.Id, 'Draft', new Map<String, Object>{ 'name1En' => 'Falcon' });
            Service_Request__c linked = OnbTestFactory.request(c.Id, 'Draft', null);
            linked.Parent_Request__c = mine.Id;
            update linked;
            OnbTestFactory.request(other.Id, 'Draft', null);

            List<OnbApplicationService.ApplicationSummary> rows = OnbApplicationService.listForContacts(new Set<Id>{ c.Id }).get(c.Id);
            Assert.areEqual(1, rows.size());
            Assert.areEqual('Falcon', rows[0].companyName);
            Assert.isNotNull(rows[0].readinessPercent);
        }
    }
}

/**
 * Back-office review of a company registration (c-onb-officer-review on the Service Request record page).
 *
 * The Authority's case officer chooses what goes back to the applicant - whole sections, single fields, single
 * documents, or one record (an officer, a shareholder) - or approves the stage. The screen is the same review console
 * the portal simulates; here every decision is saved to Salesforce:
 *   return       Under review / Returned for correction -> Returned for correction. A Review_Round__c with one
 *                Review_Item__c per item is created (OnbCorrectionService): the portal opens exactly those items and the
 *                Entity Concierge agent explains the same ones.
 * The decision's timeline entries are stored as Application_History__c (OnbHistoryService).
 *   approve-1    Stage 1 under review -> Documents required, Stage 2. One proposed name is approved and reserved.
 *   approve-2    Stage 2 under review -> Licence issued.
 *   under-review Submitted -> Under review (start the review).
 *   payment-received  Returned for payment / Payment under verification -> Under review.
 *
 * Every decision raises the state's authorityRev, so a portal page still showing the older state cannot write it
 * back (OnbPortalController.saveRequest refuses it and the portal reloads).
 * Internal users only, with edit access to the request.
 */
public with sharing class OnbOfficerController {
    @TestVisible
    private static final Map<String, Set<String>> FROM_STATUS = new Map<String, Set<String>>{
        'return' => new Set<String>{ 'Under review', 'Returned for correction' },
        'approve-1' => new Set<String>{ 'Under review' },
        'approve-2' => new Set<String>{ 'Under review' },
        'under-review' => new Set<String>{ 'Submitted' },
        'payment-received' => new Set<String>{ 'Returned for payment', 'Payment under verification' }
    };

    public class DecisionResult {
        @AuraEnabled public Boolean success = false;
        @AuraEnabled public String message;
        @AuraEnabled public OnbPortalController.PortalRequest request;
    }

    /** The application as the portal stores it, for the review console. */
    @AuraEnabled
    public static OnbPortalController.PortalRequest getApplication(Id requestId) {
        checkAccess(requestId);
        return OnbPortalController.shape(OnbPortalController.query(new Set<Id>{ requestId })[0]);
    }

    /**
     * Saves the officer's decision.
     * @param decision       return | approve-1 | approve-2 | under-review | payment-received
     * @param stateJson      the portal state after the decision ({ app, draft }), built by the console
     * @param correctionJson for return: { stage, dueBy, officer, summary, items: [{ step, title, comment, scope, fields, docs, record, findings }] }
     * @param baseVersion    the version the officer was looking at (PortalRequest.version)
     */
    public class DocumentFile {
        @AuraEnabled public String documentId; // Application_Document__c: what the portal keeps on the record (passportDocId, aiDocId)
        @AuraEnabled public String contentDocumentId;
        @AuraEnabled public String kind;
        @AuraEnabled public String fileName;
        @AuraEnabled public String status;
    }

    /**
     * The files the applicant uploaded to this request in Salesforce (passports, and Stage 2 documents read by AI),
     * so the record page can show them on the officer, owner or document they belong to and open them.
     */
    @AuraEnabled
    public static List<DocumentFile> getDocumentFiles(Id requestId) {
        checkAccess(requestId);
        List<DocumentFile> out = new List<DocumentFile>();
        for (Application_Document__c d : [
            SELECT Id, Requirement_Key__c, Status__c, Extracted_Json__c
            FROM Application_Document__c
            WHERE Service_Request__c = :requestId
            WITH SYSTEM_MODE
            ORDER BY CreatedDate
        ]) {
            Map<String, Object> meta = OnbAi.obj(OnbDocumentReader.parseQuietly(d.Extracted_Json__c));
            String cdId = OnbAi.text(meta.get('contentDocumentId'));
            if (String.isBlank(cdId)) {
                continue;
            }
            DocumentFile f = new DocumentFile();
            f.documentId = d.Id;
            f.contentDocumentId = cdId;
            f.kind = d.Requirement_Key__c;
            f.fileName = OnbAi.text(meta.get('fileName'));
            f.status = d.Status__c;
            out.add(f);
        }
        return out;
    }

    /** The journey the application was submitted with (the current one when it has none), as JSON. */
    @AuraEnabled
    public static String getJourney(Id requestId) {
        checkAccess(requestId);
        return OnbJourneyService.forRequest([SELECT Id, Journey_Snapshot__c FROM Service_Request__c WHERE Id = :requestId]);
    }

    @AuraEnabled
    public static DecisionResult saveDecision(Id requestId, String decision, String stateJson, String correctionJson, String baseVersion) {
        checkAccess(requestId);
        if (!FROM_STATUS.containsKey(decision)) {
            throw new AuraHandledException('Unknown decision "' + decision + '".');
        }
        Service_Request__c r = [
            SELECT Id, Name, Status__c, Stage__c, LastModifiedDate, Portal_State__c
            FROM Service_Request__c
            WHERE Id = :requestId
            FOR UPDATE
        ];
        if (String.isNotBlank(baseVersion) && baseVersion != String.valueOf(r.LastModifiedDate.getTime())) {
            throw new AuraHandledException('This application changed since you opened it. Reload the page and review it again.');
        }
        if (!FROM_STATUS.get(decision).contains(r.Status__c)) {
            throw new AuraHandledException('This cannot be done while the application is "' + r.Status__c + '".');
        }
        Integer stage = r.Stage__c == 2 ? 2 : 1;
        if ((decision == 'approve-1' && stage != 1) || (decision == 'approve-2' && stage != 2)) {
            throw new AuraHandledException('The application is in Stage ' + stage + '.');
        }

        String msg;
        Savepoint sp = Database.setSavepoint(); // a decision is saved whole or not at all
        try {
            Map<String, Object> state = readState(stateJson);
            Map<String, Object> app = state.get('app') instanceof Map<String, Object> ? (Map<String, Object>) state.get('app') : new Map<String, Object>();
            app.put('authorityRev', authorityRev(r.Portal_State__c) + 1);
            app.put('stage', decision == 'approve-1' ? 2 : stage);
            state.put('app', app);

            Service_Request__c upd = new Service_Request__c(Id = r.Id);
            switch on decision {
                when 'return' {
                    upd.Status__c = 'Returned for correction';
                    upd.Correction_Draft__c = null; // a new request replaces any correction in progress
                    Map<String, Object> corr = readCorrection(correctionJson);
                    msg = returnItems(r, stage, corr);
                    markReturned(r.Id, corr);
                    app.remove('correction'); // the round records are the correction now
                    app.remove('corrections');
                }
                when 'approve-1' {
                    upd.Status__c = 'Documents required';
                    upd.Stage__c = 2;
                    Map<String, Object> na = app.get('nameApproval') instanceof Map<String, Object> ? (Map<String, Object>) app.get('nameApproval') : null;
                    if (na != null && na.get('status') == 'Approved') {
                        upd.Name_Approval_Status__c = 'Approved';
                    }
                    OnbCorrectionService.closeOpen(r.Id, 'closed');
                    msg = 'Stage 1 approved - Stage 2 (documents) is open for the applicant.';
                }
                when 'approve-2' {
                    upd.Status__c = 'Licence issued';
                    OnbCorrectionService.closeOpen(r.Id, 'closed');
                    msg = 'Stage 2 approved - licence issued.';
                }
                when 'under-review' {
                    upd.Status__c = 'Under review';
                    msg = 'Review started.';
                }
                when else {
                    upd.Status__c = 'Under review';
                    msg = 'Payment received - the review continues.';
                }
            }
            // the decision's timeline entries (returned, approved, licence issued ...) are records; the state keeps the rest
            OnbHistoryService.sync(r.Id, app, OnbHistoryService.SOURCE_BACK_OFFICE);
            upd.Portal_State__c = OnbPortalController.storedState(state, r.Id);
            Database.update(upd, AccessLevel.USER_MODE);
            OnbAuditService.save(
                new List<Agent_Action_Audit__c>{ OnbAuditService.entry('OfficerDecision', r.Id, null, null, 'Success', (decision + ': ' + msg).left(255)) }
            );
        } catch (Exception e) {
            Database.rollback(sp);
            throw e instanceof AuraHandledException ? e : new AuraHandledException(e.getMessage());
        }

        DecisionResult res = new DecisionResult();
        res.success = true;
        res.message = msg;
        res.request = OnbPortalController.shape(OnbPortalController.query(new Set<Id>{ r.Id })[0]);
        return res;
    }

    /* ------------------------------------------------------------------ return for correction */

    /** One open review round with an item per returned item (OnbCorrectionService); an open round is replaced. */
    private static String returnItems(Service_Request__c r, Integer stage, Map<String, Object> corr) {
        try {
            Review_Round__c round = OnbCorrectionService.openRound(r.Id, stage, corr);
            Integer n = [SELECT COUNT() FROM Review_Item__c WHERE Review_Round__c = :round.Id];
            // plain-language explanations of the items for the applicant, written in the background as this officer (P6)
            if (!Test.isRunningTest()) {
                System.enqueueJob(new OnbAiJob(OnbAiJob.EXPLAIN_ITEMS, OnbReturnExplainer.itemsOfRounds(new Set<Id>{ round.Id }), 'en'));
            }
            return n + ' item(s) returned to the applicant for correction (Stage ' + stage + ').';
        } catch (OnbException e) {
            throw new AuraHandledException(e.getMessage());
        }
    }

    /** The copilot findings the returned items came from (items[].findings) have been sent: no longer part of the next return. */
    private static void markReturned(Id requestId, Map<String, Object> corr) {
        Set<String> ids = new Set<String>();
        for (Object o : OnbAi.items(corr.get('items'))) {
            ids.addAll(OnbAi.texts(OnbAi.obj(o).get('findings')));
        }
        if (ids.isEmpty()) {
            return;
        }
        List<Consistency_Finding__c> sent = [SELECT Id FROM Consistency_Finding__c WHERE Service_Request__c = :requestId AND Id IN :ids WITH USER_MODE];
        for (Consistency_Finding__c f : sent) {
            f.Officer_Decision__c = 'Return to applicant';
            f.Status__c = 'Returned';
        }
        Database.update(sent, AccessLevel.USER_MODE);
    }

    /* ------------------------------------------------------------------ helpers */

    /** How many Authority decisions the stored portal state has seen. */
    public static Integer authorityRev(String stateJson) {
        if (String.isBlank(stateJson)) {
            return 0;
        }
        try {
            Object parsed = JSON.deserializeUntyped(stateJson);
            if (parsed instanceof Map<String, Object> && ((Map<String, Object>) parsed).get('app') instanceof Map<String, Object>) {
                Object v = ((Map<String, Object>) ((Map<String, Object>) parsed).get('app')).get('authorityRev');
                return v == null ? 0 : Integer.valueOf(String.valueOf(v));
            }
        } catch (Exception e) {
            return 0;
        }
        return 0;
    }

    private static void checkAccess(Id requestId) {
        if (requestId == null || OnbAccess.currentUserContactId() != null) {
            throw new AuraHandledException('Only Authority staff can review applications here.');
        }
        List<UserRecordAccess> access = [
            SELECT RecordId, HasEditAccess
            FROM UserRecordAccess
            WHERE UserId = :UserInfo.getUserId() AND RecordId = :requestId
        ];
        if (access.isEmpty() || !access[0].HasEditAccess) {
            throw new AuraHandledException('You do not have edit access to this application.');
        }
    }

    private static Map<String, Object> readState(String raw) {
        try {
            Object parsed = String.isBlank(raw) ? null : JSON.deserializeUntyped(raw);
            if (parsed instanceof Map<String, Object>) {
                return (Map<String, Object>) parsed;
            }
        } catch (Exception e) {
            // reported below
        }
        throw new AuraHandledException('The application state could not be read.');
    }

    private static Map<String, Object> readCorrection(String raw) {
        try {
            Object parsed = String.isBlank(raw) ? null : JSON.deserializeUntyped(raw);
            if (parsed instanceof Map<String, Object>) {
                return (Map<String, Object>) parsed;
            }
        } catch (Exception e) {
            // reported below
        }
        throw new AuraHandledException('The correction request could not be read.');
    }


}

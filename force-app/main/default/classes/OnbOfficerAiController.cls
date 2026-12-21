/**
 * Review copilot for the Authority's case officer (c-onb-officer-copilot on the Service Request record page).
 *
 *  I1  generateSummary - an AI summary of the application (Onb_Officer_Summary): what is being set up, who owns and runs
 *      it, what changed since the last return, what needs attention. Kept in a Copilot_Note__c (kind summary) with a hash
 *      of the data it was written from, so the officer sees when it is out of date. Notes are child records: writing them
 *      leaves the request's LastModifiedDate alone, so the review console's version check is not tripped.
 *  I2  runChecks - consistency and risk findings: rules first (OnbConsistencyRules), then an AI review for what rules
 *      cannot see (Onb_Consistency_Review). Stored as Consistency_Finding__c; the officer decides each one
 *      (Return to applicant / Accepted). Decided findings survive a re-run; a decided finding the rules no longer raise
 *      is marked Resolved. "Return to applicant" picks an item in the review console; that item and the comment are kept
 *      on the finding (decideFindings) until the officer sends the request, which marks it Returned (OnbOfficerController).
 *
 * The officer decides; nothing here changes the application or its status. Runs as the officer (with sharing, user
 * mode): internal users with edit access to the request, and the Prompt Template User permission for the AI parts.
 */
public with sharing class OnbOfficerAiController {
    public static final String SOURCE_RULE = 'Rule';
    public static final String SOURCE_AI = 'AI';
    private static final String RETURN_IT = 'Return to applicant';

    public class FindingRow {
        @AuraEnabled public String id;
        @AuraEnabled public String key;
        @AuraEnabled public String title;
        @AuraEnabled public String severity;
        @AuraEnabled public String source;
        @AuraEnabled public String explanation;
        @AuraEnabled public String decision;
        @AuraEnabled public String status;
        @AuraEnabled public String contentDocumentId;
        @AuraEnabled public String documentId; // Application_Document__c the finding is about
        @AuraEnabled public String requirementKey; // ... and the document it was uploaded as
        @AuraEnabled public String item; // item of the correction request, e.g. d:documents:lease (c/onbFindingTargets)
        @AuraEnabled public String comment; // what the applicant is told
    }

    public class Copilot {
        @AuraEnabled public String summaryJson; // { headline, facts[{label,value}], ownership, sinceLastReturn[], attention[] }
        @AuraEnabled public String summaryAt;
        @AuraEnabled public String summaryBy;
        @AuraEnabled public Boolean summaryStale = false;
        @AuraEnabled public String checksAt;
        @AuraEnabled public String checksBy;
        @AuraEnabled public String checksNote; // e.g. the AI review could not run
        @AuraEnabled public List<FindingRow> findings = new List<FindingRow>();
    }

    /* ------------------------------------------------------------------ read */

    @AuraEnabled
    public static Copilot getCopilot(Id requestId) {
        checkAccess(requestId, false);
        Ctx c = load(requestId);
        return shape(c, null);
    }

    /* ------------------------------------------------------------------ I1 summary */

    @AuraEnabled
    public static Copilot generateSummary(Id requestId) {
        checkAccess(requestId, true);
        Ctx c = load(requestId);
        Map<String, Object> ans;
        try {
            ans = OnbAi.json(OnbAi.OFFICER_SUMMARY, new Map<String, Object>{ 'applicationJson' => JSON.serialize(c.digest) });
        } catch (OnbException e) {
            throw new AuraHandledException(e.getMessage());
        }
        Map<String, Object> summary = new Map<String, Object>{
            'headline' => OnbAi.text(ans.get('headline')),
            'facts' => OnbAi.items(ans.get('facts')),
            'ownership' => OnbAi.text(ans.get('ownership')),
            'sinceLastReturn' => OnbAi.texts(ans.get('sinceLastReturn')),
            'attention' => OnbAi.texts(ans.get('attention'))
        };
        saveNote(c, 'summary', new Map<String, Object>{ 'content' => summary, 'at' => now(), 'by' => UserInfo.getName() }, c.hash);
        audit(requestId, 'AiOfficerSummary', 'Summary written');
        return shape(load(requestId), null);
    }

    /* ------------------------------------------------------------------ I2 checks */

    @AuraEnabled
    public static Copilot runChecks(Id requestId) {
        checkAccess(requestId, true);
        Ctx c = load(requestId);
        List<OnbConsistencyRules.Finding> found = OnbConsistencyRules.evaluate(c.data, c.docs, Date.today());

        // AI review: only what the rules cannot see. Called before any DML (callout first).
        String note;
        try {
            List<String> already = new List<String>();
            for (OnbConsistencyRules.Finding f : found) {
                already.add(f.title);
            }
            Map<String, Object> ans = OnbAi.json(OnbAi.CONSISTENCY_REVIEW, new Map<String, Object>{
                'applicationJson' => JSON.serialize(c.digest),
                'ruleFindings' => already.isEmpty() ? 'none' : '- ' + String.join(already, '\n- ')
            });
            Integer n = 0;
            for (Object o : OnbAi.items(ans.get('findings'))) {
                Map<String, Object> m = OnbAi.obj(o);
                String title = OnbAi.text(m.get('title'));
                if (String.isBlank(title) || n >= 5) {
                    continue;
                }
                String sev = OnbAi.text(m.get('severity')) == 'Warning' ? 'Warning' : 'Info'; // AI observations are never Critical
                String expl = OnbAi.text(m.get('explanation'));
                String ev = OnbAi.text(m.get('evidence'));
                OnbConsistencyRules.Finding f = new OnbConsistencyRules.Finding('AI', aiKey(title), sev, title,
                    (expl == null ? '' : expl) + (String.isBlank(ev) ? '' : '\nEvidence: ' + ev));
                f.evidence.put('source', SOURCE_AI);
                found.add(f);
                n++;
            }
        } catch (Exception e) {
            note = 'Rule checks ran; the AI review could not run (' + e.getMessage().left(160) + ').';
        }

        Map<String, Consistency_Finding__c> existing = new Map<String, Consistency_Finding__c>();
        for (Consistency_Finding__c f : c.findings) {
            existing.put(f.Rule__c, f);
        }
        Set<String> nowKeys = new Set<String>();
        List<Consistency_Finding__c> ins = new List<Consistency_Finding__c>();
        List<Consistency_Finding__c> upd = new List<Consistency_Finding__c>();
        List<Consistency_Finding__c> del = new List<Consistency_Finding__c>();
        for (OnbConsistencyRules.Finding f : found) {
            if (nowKeys.contains(f.key)) {
                continue;
            }
            nowKeys.add(f.key);
            Consistency_Finding__c old = existing.get(f.key);
            String source = f.evidence.get('source') == SOURCE_AI ? SOURCE_AI : SOURCE_RULE;
            // sent back (or fixed) earlier and raised again now that the application is with us: to be decided afresh
            Boolean again = old != null && old.Officer_Decision__c == RETURN_IT && (old.Status__c == 'Resolved' || (old.Status__c == 'Returned' && c.r.Status__c == 'Under review'));
            if (again) {
                upd.add(new Consistency_Finding__c(Id = old.Id, Title__c = f.title, Explanation__c = f.explanation, Severity__c = f.severity,
                    Evidence_Json__c = JSON.serialize(f.evidence), Status__c = 'Open', Officer_Decision__c = 'Pending', Return_Item__c = null, Return_Comment__c = null));
            } else if (old != null && old.Officer_Decision__c != 'Pending') {
                // decided: keep the decision, refresh the wording
                upd.add(new Consistency_Finding__c(Id = old.Id, Title__c = f.title, Explanation__c = f.explanation, Severity__c = f.severity,
                    Evidence_Json__c = JSON.serialize(f.evidence), Status__c = old.Officer_Decision__c == 'Accepted' ? 'Dismissed' : old.Status__c));
            } else if (old != null) {
                upd.add(new Consistency_Finding__c(Id = old.Id, Title__c = f.title, Explanation__c = f.explanation, Severity__c = f.severity,
                    Evidence_Json__c = JSON.serialize(f.evidence), Status__c = 'Open', Source__c = source));
            } else {
                ins.add(new Consistency_Finding__c(Service_Request__c = requestId, Rule__c = f.key, Title__c = f.title, Explanation__c = f.explanation,
                    Severity__c = f.severity, Status__c = 'Open', Officer_Decision__c = 'Pending', Source__c = source, Evidence_Json__c = JSON.serialize(f.evidence)));
            }
        }
        for (Consistency_Finding__c old : c.findings) {
            if (nowKeys.contains(old.Rule__c)) {
                continue;
            }
            if (old.Officer_Decision__c == 'Pending') {
                del.add(old); // no longer raised and nobody decided it
            } else if (old.Status__c != 'Resolved') {
                upd.add(new Consistency_Finding__c(Id = old.Id, Status__c = 'Resolved')); // the applicant fixed it
            }
        }
        Database.insert(ins, AccessLevel.USER_MODE);
        Database.update(upd, AccessLevel.USER_MODE);
        Database.delete(del, AccessLevel.USER_MODE);
        saveNote(c, 'checks', new Map<String, Object>{ 'at' => now(), 'by' => UserInfo.getName(), 'note' => note, 'count' => nowKeys.size() }, null);
        audit(requestId, 'AiConsistencyChecks', nowKeys.size() + ' finding(s)' + (note == null ? '' : '; AI review not run'));
        return shape(load(requestId), note);
    }

    /**
     * Saves what the officer decided about findings of one request, all or none.
     * @param changesJson [{ id, decision?, item?, comment? }] - only the values given are changed.
     *                    decision: Return to applicant | Accepted | Pending (undo; the item is cleared, the comment kept)
     */
    @AuraEnabled
    public static void decideFindings(Id requestId, String changesJson) {
        checkAccess(requestId, true);
        Map<Id, Map<String, Object>> changes = new Map<Id, Map<String, Object>>();
        try {
            for (Object o : (List<Object>) JSON.deserializeUntyped(changesJson)) {
                Map<String, Object> m = (Map<String, Object>) o;
                changes.put((Id) m.get('id'), m);
            }
        } catch (Exception e) {
            throw new AuraHandledException('The decision could not be read.');
        }
        List<Consistency_Finding__c> upd = new List<Consistency_Finding__c>();
        List<String> decided = new List<String>();
        for (Consistency_Finding__c f : [
            SELECT Id, Rule__c
            FROM Consistency_Finding__c
            WHERE Id IN :changes.keySet() AND Service_Request__c = :requestId
            WITH USER_MODE
        ]) {
            Map<String, Object> m = changes.get(f.Id);
            Consistency_Finding__c row = new Consistency_Finding__c(Id = f.Id);
            if (m.containsKey('item')) {
                row.Return_Item__c = text(m.get('item'), 255);
            }
            if (m.containsKey('comment')) {
                row.Return_Comment__c = text(m.get('comment'), 4000);
            }
            if (m.containsKey('decision')) {
                String decision = String.valueOf(m.get('decision'));
                if (decision != RETURN_IT && decision != 'Accepted' && decision != 'Pending') {
                    throw new AuraHandledException('Unknown decision "' + decision + '".');
                }
                row.Officer_Decision__c = decision;
                row.Status__c = decision == 'Accepted' ? 'Dismissed' : 'Open';
                if (decision == 'Pending') {
                    row.Return_Item__c = null;
                }
                decided.add(f.Rule__c + ': ' + decision);
            }
            upd.add(row);
        }
        if (upd.size() != changes.size()) {
            throw new AuraHandledException('A finding is no longer there. Reload the page.');
        }
        Database.update(upd, AccessLevel.USER_MODE);
        if (!decided.isEmpty()) {
            audit(requestId, 'OfficerFindingDecision', String.join(decided, '; ').left(255));
        }
    }

    /* ------------------------------------------------------------------ helpers */

    private class Ctx {
        Service_Request__c r;
        Map<String, Object> data;
        List<Application_Document__c> docs;
        List<Consistency_Finding__c> findings;
        Map<String, Object> digest;
        String hash;
        Map<String, Copilot_Note__c> notes = new Map<String, Copilot_Note__c>();
    }

    private static Ctx load(Id requestId) {
        Ctx c = new Ctx();
        c.r = [
            SELECT Id, Name, Status__c, Stage__c, Submitted_On__c, Name_Approval_Status__c, Application_Data__c,
                (SELECT Id, Kind__c, Content_Json__c, Input_Hash__c FROM Copilot_Notes__r),
                (SELECT Id, Status__c, Extracted_Json__c, Requirement_Key__c FROM Documents__r ORDER BY CreatedDate DESC),
                (SELECT Id, Rule__c, Title__c, Explanation__c, Severity__c, Status__c, Officer_Decision__c, Source__c, Evidence_Json__c, Return_Item__c, Return_Comment__c
                 FROM Consistency_Findings__r ORDER BY CreatedDate),
                (SELECT Entry_Date__c, Who__c, Title__c, Text__c FROM History_Entries__r ORDER BY Logged_At__c DESC NULLS LAST, CreatedDate DESC LIMIT 15)
            FROM Service_Request__c
            WHERE Id = :requestId
            WITH USER_MODE
        ];
        List<Review_Round__c> rounds = [
            SELECT Label__c, Status__c, Returned_On__c, Due_Date__c, Resubmitted_On__c,
                (SELECT Title__c, Comment__c, Outcome__c, Applicant_Note__c, Changes_Json__c FROM Review_Items__r ORDER BY CreatedDate)
            FROM Review_Round__c
            WHERE Service_Request__c = :requestId
            WITH USER_MODE
            ORDER BY Round_No__c
        ];
        c.data = OnbData.read(c.r.Application_Data__c);
        c.docs = latestPerFile(c.r.Documents__r);
        c.findings = c.r.Consistency_Findings__r;
        c.digest = OnbApplicationDigest.build(c.r, c.data, c.docs, rounds, c.r.History_Entries__r);
        c.hash = OnbApplicationDigest.hash(c.digest);
        for (Copilot_Note__c n : c.r.Copilot_Notes__r) {
            c.notes.put(n.Kind__c, n);
        }
        return c;
    }

    /** Documents that were read (Extracted), newest first; older reads of the same kind and file are dropped. Bulk uploads
     *  the applicant has not filed yet are not part of the application. */
    private static List<Application_Document__c> latestPerFile(List<Application_Document__c> docs) {
        List<Application_Document__c> out = new List<Application_Document__c>();
        for (Application_Document__c d : docs) {
            if (d.Status__c == OnbDocumentReader.STATUS_EXTRACTED && d.Requirement_Key__c != OnbDocumentSorter.UNFILED) {
                out.add(d);
            }
        }
        return out;
    }

    private static Copilot shape(Ctx c, String note) {
        Copilot out = new Copilot();
        Copilot_Note__c sn = c.notes.get('summary');
        Map<String, Object> s = OnbAi.obj(sn == null ? null : OnbDocumentReader.parseQuietly(sn.Content_Json__c));
        if (!s.isEmpty()) {
            out.summaryJson = JSON.serialize(s.get('content'));
            out.summaryAt = OnbAi.text(s.get('at'));
            out.summaryBy = OnbAi.text(s.get('by'));
            out.summaryStale = sn.Input_Hash__c != c.hash;
        }
        Copilot_Note__c kn = c.notes.get('checks');
        Map<String, Object> k = OnbAi.obj(kn == null ? null : OnbDocumentReader.parseQuietly(kn.Content_Json__c));
        out.checksAt = OnbAi.text(k.get('at'));
        out.checksBy = OnbAi.text(k.get('by'));
        out.checksNote = note != null ? note : OnbAi.text(k.get('note'));
        Map<String, String> requirementKeys = new Map<String, String>();
        for (Application_Document__c d : c.docs) {
            requirementKeys.put(d.Id, d.Requirement_Key__c);
        }
        for (Consistency_Finding__c f : c.findings) {
            FindingRow r = new FindingRow();
            r.id = f.Id;
            r.key = f.Rule__c;
            r.title = String.isBlank(f.Title__c) ? f.Rule__c : f.Title__c;
            r.severity = f.Severity__c;
            r.source = String.isBlank(f.Source__c) ? SOURCE_RULE : f.Source__c;
            r.explanation = f.Explanation__c;
            r.decision = f.Officer_Decision__c;
            r.status = f.Status__c;
            Map<String, Object> evidence = OnbAi.obj(OnbDocumentReader.parseQuietly(f.Evidence_Json__c));
            r.contentDocumentId = OnbAi.text(evidence.get('contentDocumentId'));
            r.documentId = OnbAi.text(evidence.get('documentId'));
            r.requirementKey = requirementKeys.get(r.documentId);
            r.item = f.Return_Item__c;
            r.comment = f.Return_Comment__c;
            out.findings.add(r);
        }
        return out;
    }

    private static void saveNote(Ctx c, String kind, Map<String, Object> content, String hash) {
        Copilot_Note__c n = c.notes.get(kind);
        Copilot_Note__c row = new Copilot_Note__c(Kind__c = kind, Content_Json__c = JSON.serialize(content).left(131072), Input_Hash__c = hash);
        if (n == null) {
            row.Service_Request__c = c.r.Id;
            Database.insert(row, AccessLevel.USER_MODE);
        } else {
            row.Id = n.Id;
            Database.update(row, AccessLevel.USER_MODE);
        }
    }

    private static String aiKey(String title) {
        String t = title.toLowerCase().replaceAll('[^a-z0-9]', '');
        return EncodingUtil.convertToHex(Crypto.generateDigest('MD5', Blob.valueOf(t))).left(16);
    }

    private static String text(Object o, Integer max) {
        return o == null ? null : String.valueOf(o).left(max);
    }

    private static String now() {
        return System.now().formatGmt('yyyy-MM-dd\'T\'HH:mm:ss\'Z\'');
    }

    private static void audit(Id requestId, String action, String message) {
        Agent_Action_Audit__c a = OnbAuditService.entry(action, requestId, null, null, 'Success', message);
        a.Channel__c = 'Officer';
        OnbAuditService.save(new List<Agent_Action_Audit__c>{ a });
    }

    private static void checkAccess(Id requestId, Boolean edit) {
        if (requestId == null || OnbAccess.currentUserContactId() != null) {
            throw new AuraHandledException('Only Authority staff can use the review copilot.');
        }
        List<UserRecordAccess> access = [
            SELECT RecordId, HasReadAccess, HasEditAccess
            FROM UserRecordAccess
            WHERE UserId = :UserInfo.getUserId() AND RecordId = :requestId
        ];
        if (access.isEmpty() || !(edit ? access[0].HasEditAccess : access[0].HasReadAccess)) {
            throw new AuraHandledException('You do not have ' + (edit ? 'edit' : 'read') + ' access to this application.');
        }
    }
}

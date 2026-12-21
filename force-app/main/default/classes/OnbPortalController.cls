/**
 * Backend of the Customer Onboarding portal for signed-in applicants: their service requests (Service_Request__c)
 * are read from and saved to Salesforce, so the agent and the portal work on the same records.
 *
 * Storage is deliberately coarse (POC): the form answers stay in Application_Data__c (the agent reads and writes it
 * too), everything else the portal tracks - dates, history, correction rounds, payment, name approval, Document
 * Notarization, form progress - is one JSON document in Portal_State__c, and a correction in progress is kept in
 * Correction_Draft__c. Only the fields other parts of the org rely on are kept as real fields: status, submitted
 * date, name approval status (locks the names for the agent) and the driving answers (entity, holders, facility,
 * regulated - the rules engine reads them from the record).
 *
 * Runs without sharing because portal users have no access to the application objects yet. Access is decided by
 * OnbAccess (the applicant, or a party with portal access), the same gate the agent actions use. Guests and internal
 * users get null from getMyRequests and the portal keeps its sample data.
 *
 * The applicant cannot move the workflow beyond their own steps: saveRequest accepts only the status changes an
 * applicant makes (submit Stage 1, submit Stage 2, resubmit, pay - APPLICANT_MOVES), only None/Rejected -> Submitted for name approval, and
 * answers only while the request is a draft or returned to them. Anything else is kept as stored and reported.
 * Officer decisions must come from Salesforce, so the portal's simulated officer view no longer changes real records.
 *
 * Submission is refused when the direct shareholders do not match the set-up answer (OnbShareholderRule).
 *
 * POC limit: other answers saved here skip the agent's field rules (a draft may be incomplete; the form validates itself).
 */
public without sharing class OnbPortalController {
    private static final Pattern FIELD_NAME = Pattern.compile('^[A-Za-z][A-Za-z0-9_]{0,79}$');
    private static final Integer MAX_JSON = 131072; // length of the long text fields
    /** Status changes an applicant may make from the portal: current status -> allowed new statuses. */
    @TestVisible
    private static final Map<String, Set<String>> APPLICANT_MOVES = new Map<String, Set<String>>{
        'Draft' => new Set<String>{ 'Submitted', 'Under review' },
        'Returned for correction' => new Set<String>{ 'Under review' },
        'Documents requested' => new Set<String>{ 'Under review' },
        'Documents required' => new Set<String>{ 'Under review' }, // Stage 2 (documents) submitted
        'Returned for payment' => new Set<String>{ 'Under review', 'Payment under verification' }
    };
    /** Statuses in which the applicant may change answers. */
    public static final Set<String> ANSWERS_OPEN = new Set<String>{ 'Draft', 'Returned for correction', 'Documents requested', 'Documents required' };

    @TestVisible
    private static final Map<String, Schema.SObjectField> DRIVER_FIELDS = new Map<String, Schema.SObjectField>{
        'entity' => Service_Request__c.Entity_Type__c,
        'holders' => Service_Request__c.Holders__c,
        'facility' => Service_Request__c.Facility__c,
        'regulated' => Service_Request__c.Regulated__c
    };

    public class PortalUser {
        @AuraEnabled public String firstName;
        @AuraEnabled public String lastName;
        @AuraEnabled public String email;
    }

    public class PortalRequest {
        @AuraEnabled public String id;
        @AuraEnabled public String srNo;
        @AuraEnabled public String status;
        @AuraEnabled public Integer stage; // 1 application and payment, 2 documents (Stage__c, set by the Authority)
        @AuraEnabled public String createdOn;
        @AuraEnabled public String dataJson;
        @AuraEnabled public String stateJson;
        @AuraEnabled public String corrDraftJson;
        @AuraEnabled public String version;
        @AuraEnabled public String journeyVersion; // the journey the request was submitted with; blank: the current one
    }

    public class PortalData {
        @AuraEnabled public PortalUser user;
        @AuraEnabled public List<PortalRequest> requests = new List<PortalRequest>();
    }

    public class SaveResult {
        @AuraEnabled public Boolean success = false;
        @AuraEnabled public String message;
        @AuraEnabled public PortalRequest request;
        @AuraEnabled public Boolean stale = false; // the Authority decided meanwhile: nothing was saved, show request
    }

    /* ------------------------------------------------------------------ read */

    /**
     * The signed-in applicant and the one application they work on: the newest they may act on that is not cancelled
     * (an applicant has one application at a time). Null for guests and internal users.
     */
    @AuraEnabled
    public static PortalData getMyRequests() {
        Id contactId = OnbAccess.currentUserContactId();
        if (contactId == null) {
            return null;
        }
        Contact c = [SELECT FirstName, LastName, Email FROM Contact WHERE Id = :contactId];
        PortalData out = new PortalData();
        out.user = new PortalUser();
        out.user.firstName = c.FirstName;
        out.user.lastName = c.LastName;
        out.user.email = c.Email;
        Set<Id> ids = OnbAccess.applicationIdsByContact(new Set<Id>{ contactId }).get(contactId);
        if (ids != null && !ids.isEmpty()) {
            for (Service_Request__c r : query(ids)) {
                if (!OnbAccess.CLOSED.contains(r.Status__c)) {
                    out.requests.add(shape(r)); // newest first: the first one that is not cancelled
                    break;
                }
            }
        }
        return out;
    }

    /* ------------------------------------------------------------------ journey */

    /**
     * The journey (steps, fields, options, documents, fees) as JSON, built from custom metadata: for a request, the one
     * it was submitted with; without one (start screen, new application), the current one. Null when no journey is
     * configured - the portal keeps its built-in copy.
     */
    @AuraEnabled
    public static String getJourney(Id requestId) {
        Id contactId = OnbAccess.currentUserContactId();
        if (contactId == null) {
            throw new AuraHandledException(OnbAccess.NOT_FOUND);
        }
        if (requestId == null) {
            return OnbJourneyService.liveJson();
        }
        if (!OnbAccess.accessiblePairs(new Set<Id>{ contactId }, new Set<Id>{ requestId }).contains(OnbAccess.key(contactId, requestId))) {
            throw new AuraHandledException(OnbAccess.NOT_FOUND);
        }
        return OnbJourneyService.forRequest([SELECT Id, Journey_Snapshot__c FROM Service_Request__c WHERE Id = :requestId WITH SYSTEM_MODE]);
    }

    /* ------------------------------------------------------------------ create */

    /**
     * A new, empty Draft for the signed-in applicant. The form's first step answers the driving questions.
     * Refused while the applicant has an application that is not cancelled: one application at a time.
     */
    @AuraEnabled
    public static PortalRequest createRequest() {
        Id contactId = OnbAccess.currentUserContactId();
        if (contactId == null) {
            throw new AuraHandledException('Sign in to start an application.');
        }
        Service_Request__c open = OnbAccess.openApplications(new Set<Id>{ contactId }).get(contactId);
        if (open != null) {
            throw new AuraHandledException(OnbAccess.oneAtATime(open));
        }
        Service_Request__c r = new Service_Request__c(
            Service_Code__c = OnbApplicationService.SERVICE_CODE,
            Status__c = 'Draft',
            Applicant__c = contactId,
            Name_Approval_Status__c = 'None',
            Application_Data__c = '{}'
        );
        Database.insert(r, AccessLevel.SYSTEM_MODE);
        OnbEvents.publish(new Map<Id, String>{ r.Id => OnbEvents.DRAFT_CREATED });
        OnbAuditService.save(
            new List<Agent_Action_Audit__c>{ OnbAuditService.entry('PortalCreateRequest', r.Id, contactId, null, 'Success', 'Draft created in the portal') }
        );
        return shape(query(new Set<Id>{ r.Id })[0]);
    }

    /* ------------------------------------------------------------------ the application on screen */

    /**
     * Records that the applicant opened this application in the portal. The Entity Concierge saves to the
     * application opened most recently (OnbApplicationService.currentApplication), so what the applicant tells the
     * agent lands on the record they are looking at. Only the timestamp changes.
     */
    @AuraEnabled
    public static void markOpened(Id requestId) {
        Id contactId = OnbAccess.currentUserContactId();
        if (contactId == null || requestId == null
            || !OnbAccess.accessiblePairs(new Set<Id>{ contactId }, new Set<Id>{ requestId }).contains(OnbAccess.key(contactId, requestId))) {
            throw new AuraHandledException(OnbAccess.NOT_FOUND);
        }
        Database.update(new Service_Request__c(Id = requestId, Portal_Opened_At__c = System.now()), AccessLevel.SYSTEM_MODE);
    }

    /* ------------------------------------------------------------------ save */

    /**
     * Saves one request from the portal.
     *
     * @param changesJson   form answers that changed since the portal last read the request ({} for none). Each one
     *                      replaces the stored answer, so answers the agent saved meanwhile are kept. Blank clears.
     * @param stateJson     the whole portal state document (replaces Portal_State__c)
     * @param corrDraftJson the correction in progress (replaces Correction_Draft__c; blank clears it)
     * @param status        the request status; must be a Status__c value
     */
    @AuraEnabled
    public static SaveResult saveRequest(Id requestId, String changesJson, String stateJson, String corrDraftJson, String status) {
        Id contactId = OnbAccess.currentUserContactId();
        if (contactId == null || requestId == null
            || !OnbAccess.accessiblePairs(new Set<Id>{ contactId }, new Set<Id>{ requestId }).contains(OnbAccess.key(contactId, requestId))) {
            throw new AuraHandledException(OnbAccess.NOT_FOUND);
        }
        Map<String, Object> changes = readJson(changesJson, 'changes');
        Map<String, Object> state = readJson(stateJson, 'request state');
        readJson(corrDraftJson, 'correction draft');
        if (String.isNotBlank(status) && !picklist(Service_Request__c.Status__c).contains(status)) {
            throw new AuraHandledException('"' + status + '" is not a request status.');
        }

        Service_Request__c r = [
            SELECT Id, Status__c, Submitted_On__c, Name_Approval_Status__c, Application_Data__c, Portal_State__c, Correction_Draft__c,
                Journey_Version__c
            FROM Service_Request__c
            WHERE Id = :requestId
            FOR UPDATE
        ];
        // a page still showing the state before the Authority's latest decision (return, approval) must not write it back
        Integer storedRev = OnbOfficerController.authorityRev(r.Portal_State__c);
        if (String.isNotBlank(stateJson) && OnbOfficerController.authorityRev(stateJson) < storedRev) {
            SaveResult stale = new SaveResult();
            stale.stale = true;
            stale.message = 'The Authority updated this application meanwhile. The latest version is shown - nothing was saved.';
            stale.request = shape(query(new Set<Id>{ r.Id })[0]);
            return stale;
        }
        List<String> refused = new List<String>();
        Map<String, Object> data = OnbData.read(r.Application_Data__c);
        Map<String, Object> before = new Map<String, Object>();
        Map<String, Object> after = new Map<String, Object>();
        if (!changes.isEmpty() && !ANSWERS_OPEN.contains(r.Status__c)) {
            refused.add('answers cannot be changed while the request is ' + r.Status__c);
            changes = new Map<String, Object>();
        }
        for (String k : changes.keySet()) {
            if (!FIELD_NAME.matcher(k).matches()) {
                continue;
            }
            Object v = changes.get(k);
            before.put(k, data.get(k));
            after.put(k, v);
            if (OnbRules.isBlank(v)) {
                data.remove(k);
            } else {
                data.put(k, v);
            }
        }

        Service_Request__c upd = new Service_Request__c(Id = r.Id);
        String dataOut = JSON.serialize(data);
        String stateOut = String.isBlank(stateJson) ? null : stateJson;
        String corrOut = String.isBlank(corrDraftJson) ? null : corrDraftJson;
        if (dataOut.length() > MAX_JSON || (corrOut != null && corrOut.length() > MAX_JSON)) {
            throw new AuraHandledException('The application is too large to save. Remove some text or files and try again.');
        }
        upd.Application_Data__c = dataOut;
        upd.Portal_State__c = stateOut;
        upd.Correction_Draft__c = corrOut;

        // the real fields other parts of the org read
        for (String k : DRIVER_FIELDS.keySet()) {
            String v = OnbRules.text(data.get(k));
            upd.put(DRIVER_FIELDS.get(k), v != null && picklist(DRIVER_FIELDS.get(k)).contains(v) ? v : null);
        }
        Map<String, Object> app = state.get('app') instanceof Map<String, Object> ? (Map<String, Object>) state.get('app') : new Map<String, Object>();
        if (stateOut != null && OnbOfficerController.authorityRev(stateOut) != storedRev) {
            app.put('authorityRev', storedRev); // only an Authority decision raises it
            stateOut = JSON.serialize(state);
            upd.Portal_State__c = stateOut;
        }
        Map<String, Object> na = app.get('nameApproval') instanceof Map<String, Object> ? (Map<String, Object>) app.get('nameApproval') : null;
        String naStatus = na == null ? null : OnbRules.text(na.get('status'));
        String naStored = String.isBlank(r.Name_Approval_Status__c) ? 'None' : r.Name_Approval_Status__c;
        String naNew = nameApprovalMove(naStored, naStatus);
        if (naNew == null) {
            refused.add('name approval cannot be set to ' + naStatus + ' from the portal');
            naNew = naStored;
            na.put('status', naNew); // keep the portal's copy in step with the record
            stateOut = JSON.serialize(state);
            upd.Portal_State__c = stateOut;
        }
        upd.Name_Approval_Status__c = naNew;
        String newStatus = String.isNotBlank(status) ? status : r.Status__c;
        if (!statusMove(r.Status__c, newStatus)) {
            refused.add('status cannot be changed from ' + r.Status__c + ' to ' + newStatus + ' from the portal');
            newStatus = r.Status__c;
        }
        if (r.Status__c == 'Draft' && newStatus != 'Draft') {
            List<String> holderProblems = OnbShareholderRule.problems(data);
            if (!holderProblems.isEmpty()) {
                refused.add('the application was not submitted. ' + String.join(holderProblems, ' '));
                newStatus = r.Status__c;
            }
        }
        upd.Status__c = newStatus;
        if (newStatus != 'Draft' && r.Submitted_On__c == null) {
            upd.Submitted_On__c = Date.today(); // the server's date, not the browser's
        }
        if (newStatus != 'Draft') {
            OnbJourneyService.snapshot(r, upd); // the journey the applicant submitted with
        }

        // the timeline and the correction rounds are records (system of record): store what is new, and keep only the
        // portal's working state in Portal_State__c
        if (stateOut != null) {
            OnbHistoryService.sync(r.Id, app, OnbHistoryService.SOURCE_PORTAL);
            upd.Portal_State__c = storedState(state, r.Id);
        }
        Database.update(upd, AccessLevel.SYSTEM_MODE);
        if (r.Status__c == 'Returned for correction' && newStatus == 'Under review') {
            OnbCorrectionService.resubmit(r.Id, app); // what the applicant changed, item by item
        }
        if (!after.isEmpty()) {
            OnbEvents.publish(new Map<Id, String>{ r.Id => OnbEvents.FIELDS_UPDATED });
        }
        if (!after.isEmpty() || newStatus != r.Status__c) {
            String msg = after.size() + ' answer(s) saved' + (newStatus != r.Status__c ? ', status ' + r.Status__c + ' → ' + newStatus : '');
            OnbAuditService.save(
                new List<Agent_Action_Audit__c>{
                    OnbAuditService.withChange(OnbAuditService.entry('PortalSaveRequest', r.Id, contactId, null, 'Success', msg), before, after)
                }
            );
        }
        String refusedMsg = refused.isEmpty() ? null : 'Not saved: ' + String.join(refused, '; ') + '.';
        if (refusedMsg != null) {
            OnbAuditService.save(
                new List<Agent_Action_Audit__c>{ OnbAuditService.entry('PortalSaveRequest', r.Id, contactId, null, 'Rejected', refusedMsg.left(255)) }
            );
        }

        SaveResult res = new SaveResult();
        res.success = refusedMsg == null;
        res.message = refusedMsg == null ? 'Saved' : refusedMsg;
        res.request = shape(query(new Set<Id>{ r.Id })[0]);
        return res;
    }

    /* ------------------------------------------------------------------ helpers */

    public static List<Service_Request__c> query(Set<Id> ids) {
        return [
            SELECT Id, Name, Status__c, Stage__c, CreatedDate, LastModifiedDate, Application_Data__c, Portal_State__c, Correction_Draft__c,
                Journey_Version__c
            FROM Service_Request__c
            WHERE Id IN :ids
            ORDER BY CreatedDate DESC
        ];
    }

    /**
     * The portal state to store: the portal's working state only. The timeline (app.history) and the correction rounds
     * (app.correction, app.corrections) are records - Application_History__c, Review_Round__c / Review_Item__c - and
     * are put back by shape(). Requests without review rounds (older data) keep their rounds in the state.
     */
    public static String storedState(Map<String, Object> state, Id requestId) {
        Map<String, Object> out = new Map<String, Object>(state);
        if (state.get('app') instanceof Map<String, Object>) {
            Map<String, Object> app = new Map<String, Object>((Map<String, Object>) state.get('app'));
            app.remove('history');
            if ([SELECT COUNT() FROM Review_Round__c WHERE Service_Request__c = :requestId] > 0) {
                app.remove('correction');
                app.remove('corrections');
            }
            out.put('app', app);
        }
        String serialized = JSON.serialize(out);
        if (serialized.length() > MAX_JSON) {
            throw new AuraHandledException('The application is too large to save. Remove some text or files and try again.');
        }
        return serialized;
    }

    /** The portal's state of a request: what Portal_State__c holds, with the timeline and correction rounds from their records. */
    private static String portalState(Service_Request__c r) {
        Map<String, Object> state = new Map<String, Object>();
        if (String.isNotBlank(r.Portal_State__c)) {
            try {
                Object parsed = JSON.deserializeUntyped(r.Portal_State__c);
                if (parsed instanceof Map<String, Object>) {
                    state = (Map<String, Object>) parsed;
                }
            } catch (Exception e) {
                return r.Portal_State__c;
            }
        }
        List<Object> history = OnbHistoryService.read(new Set<Id>{ r.Id }).get(r.Id);
        OnbCorrectionService.PortalCorrections rounds = OnbCorrectionService.portalState(new Map<Id, String>{ r.Id => r.Status__c }).get(r.Id);
        if (history == null && rounds == null) {
            return r.Portal_State__c;
        }
        Map<String, Object> app = state.get('app') instanceof Map<String, Object> ? (Map<String, Object>) state.get('app') : new Map<String, Object>();
        if (history != null) {
            app.put('history', history);
        }
        if (rounds != null) {
            app.put('corrections', rounds.corrections);
            app.put('correction', rounds.correction);
        }
        state.put('app', app);
        return JSON.serialize(state);
    }

    public static PortalRequest shape(Service_Request__c r) {
        PortalRequest p = new PortalRequest();
        p.id = r.Id;
        p.srNo = r.Name;
        p.status = r.Status__c;
        p.stage = r.Stage__c == 2 ? 2 : 1;
        p.createdOn = String.valueOf(r.CreatedDate.date());
        p.dataJson = JSON.serialize(OnbData.read(r.Application_Data__c));
        p.stateJson = portalState(r);
        p.corrDraftJson = r.Correction_Draft__c;
        p.version = String.valueOf(r.LastModifiedDate.getTime());
        p.journeyVersion = r.Journey_Version__c;
        return p;
    }

    private static Map<String, Object> readJson(String json, String what) {
        if (String.isBlank(json)) {
            return new Map<String, Object>();
        }
        try {
            return OnbData.read(json);
        } catch (OnbException e) {
            throw new AuraHandledException('The ' + what + ' could not be read.');
        }
    }

    private static Map<Schema.SObjectField, Set<String>> picklistCache = new Map<Schema.SObjectField, Set<String>>();

    private static Set<String> picklist(Schema.SObjectField f) {
        if (!picklistCache.containsKey(f)) {
            Set<String> values = new Set<String>();
            for (Schema.PicklistEntry e : f.getDescribe().getPicklistValues()) {
                if (e.isActive()) {
                    values.add(e.getValue());
                }
            }
            picklistCache.put(f, values);
        }
        return picklistCache.get(f);
    }

    /** True when an applicant may move a request from the stored status to the requested one. */
    @TestVisible
    private static Boolean statusMove(String stored, String requested) {
        return requested == stored || (APPLICANT_MOVES.containsKey(stored) && APPLICANT_MOVES.get(stored).contains(requested));
    }

    /**
     * The name approval status to store, or null when the applicant may not make this change. Applicants only submit
     * names (from None or Rejected); approval and rejection are the Registrar's. A missing value keeps the stored one.
     */
    @TestVisible
    private static String nameApprovalMove(String stored, String requested) {
        if (String.isBlank(requested) || requested == stored) {
            return stored;
        }
        if (requested == 'Submitted' && (stored == 'None' || stored == 'Rejected')) {
            return requested;
        }
        return null;
    }

}

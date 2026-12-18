/**
 * Application operations shared by the portal form and the agent actions: list, create a draft, update answers.
 *
 * Every operation first asks OnbAccess whether the verified contact may act on the record. Writes then go through
 * OnbDml (permission check, then save) and are logged in Agent_Action_Audit__c.
 */
public with sharing class OnbApplicationService {
    public static final String SERVICE_CODE = 'ONB-CR-001';
    public static final Set<String> RETURNED = new Set<String>{ 'Returned for correction', 'Documents requested', 'Documents required' };
    public static final Set<String> NAME_FIELDS = new Set<String>{ 'name1En', 'name1Ar', 'name2En', 'name2Ar' };
    /** The set-up answers: kept on the record (the rules read them there) and in the answers JSON */
    public static final Map<String, Schema.SObjectField> SETUP_FIELDS = new Map<String, Schema.SObjectField>{
        'entity' => Service_Request__c.Entity_Type__c,
        'holders' => Service_Request__c.Holders__c,
        'facility' => Service_Request__c.Facility__c,
        'regulated' => Service_Request__c.Regulated__c
    };

    /* ------------------------------------------------------------------ list */

    public class ApplicationSummary {
        public Id applicationId;
        public String requestNumber;
        public String companyName;
        public String status;
        public Integer stage; // 1 application and payment, 2 documents (after Stage 1 is approved)
        public String stageStatus; // what to tell the applicant, e.g. "Stage 2 · Under review"
        public String entityType;
        public String legalForm;
        public String nameApprovalStatus;
        public Integer readinessPercent;
        public String nextStep;
        public Boolean actionNeeded = false;
        public Date dueDate;
        public String openRoundType;
    }

    /** The status with its stage, as the portal shows it: "Stage 1 · Under review". Final and closed statuses have no stage. */
    public static String stageStatus(String status, Integer stage) {
        if (String.isBlank(status) || NO_STAGE.contains(status)) {
            return status;
        }
        return 'Stage ' + (stage == 2 ? 2 : 1) + ' · ' + status;
    }
    private static final Set<String> NO_STAGE = new Set<String>{ 'Licence issued', 'Completed', 'Cancelled' };

    public static Map<Id, List<ApplicationSummary>> listForContacts(Set<Id> contactIds) {
        Map<Id, Set<Id>> idsByContact = OnbAccess.applicationIdsByContact(contactIds);
        Set<Id> all = new Set<Id>();
        for (Set<Id> ids : idsByContact.values()) {
            all.addAll(ids);
        }
        Map<Id, Service_Request__c> recs = new Map<Id, Service_Request__c>(OnbApplicationSelector.byIds(all));
        Map<Id, OnbReadinessService.Result> readiness = OnbReadinessService.evaluate(recs.values());

        Map<Id, List<ApplicationSummary>> out = new Map<Id, List<ApplicationSummary>>();
        for (Id contactId : idsByContact.keySet()) {
            List<ApplicationSummary> rows = new List<ApplicationSummary>();
            for (Service_Request__c r : recs.values()) { // keeps the newest-first order of the selector
                if (idsByContact.get(contactId).contains(r.Id)) {
                    rows.add(summary(r, readiness.get(r.Id)));
                }
            }
            out.put(contactId, rows);
        }
        return out;
    }

    private static ApplicationSummary summary(Service_Request__c r, OnbReadinessService.Result rd) {
        Map<String, Object> data = OnbData.read(r.Application_Data__c);
        Onb_Entity_Type__mdt et = OnbConfig.entityType(r.Entity_Type__c);
        ApplicationSummary s = new ApplicationSummary();
        s.applicationId = r.Id;
        s.requestNumber = r.Name;
        s.companyName = OnbRules.text(data.get('name1En')) != null
            ? OnbRules.text(data.get('name1En'))
            : (OnbRules.text(data.get('branchName')) != null ? OnbRules.text(data.get('branchName')) : r.Account__r?.Name);
        s.status = r.Status__c;
        s.stage = r.Stage__c == 2 ? 2 : 1;
        s.stageStatus = stageStatus(r.Status__c, s.stage);
        s.entityType = r.Entity_Type__c;
        s.legalForm = et == null ? null : et.Legal_Form__c;
        s.nameApprovalStatus = r.Name_Approval_Status__c;
        if (r.Review_Rounds__r != null && !r.Review_Rounds__r.isEmpty()) {
            s.dueDate = r.Review_Rounds__r[0].Due_Date__c;
            s.openRoundType = r.Review_Rounds__r[0].Round_Type__c;
        }
        if (r.Status__c == 'Draft') {
            s.readinessPercent = rd.percent;
            s.nextStep = rd.nextStepTitle;
            s.actionNeeded = !rd.gaps.isEmpty();
        } else {
            s.actionNeeded = RETURNED.contains(r.Status__c) || r.Status__c == 'Returned for payment';
        }
        return s;
    }

    /* ------------------------------------------------------------------ the application being worked on */

    public static final Set<String> EDITABLE = new Set<String>{ 'Draft', 'Returned for correction', 'Documents requested', 'Documents required' };

    /**
     * The application the applicant is working on: the requested one when they may act on it; otherwise the editable
     * application they last opened in the portal (Portal_Opened_At__c), so the agent changes the record on screen;
     * otherwise the newest draft, then the newest one returned to them. With draftOnly, only a Draft qualifies and
     * null is returned when there is none. Throws OnbException when nothing fits.
     */
    public static Service_Request__c currentApplication(Id contactId, Id requested, Boolean draftOnly) {
        Set<Id> ids = OnbAccess.applicationIdsByContact(new Set<Id>{ contactId }).get(contactId);
        if (ids == null || ids.isEmpty()) {
            if (draftOnly == true) {
                return null;
            }
            throw new OnbException('You have no application yet. Start one first.');
        }
        if (requested != null && !ids.contains(requested)) {
            throw new OnbException(OnbAccess.NOT_FOUND);
        }
        List<Service_Request__c> rows = OnbApplicationSelector.byIds(requested != null ? new Set<Id>{ requested } : ids);
        if (requested != null) {
            return rows[0];
        }
        // when each one was last opened in the portal: a plain timestamp, read in system mode like the access check
        Map<Id, Datetime> opened = OnbAccess.openedAt(ids);
        Service_Request__c onScreen;
        Service_Request__c draft;
        Service_Request__c returned;
        for (Service_Request__c r : rows) {
            Boolean fits = draftOnly == true ? r.Status__c == 'Draft' : EDITABLE.contains(r.Status__c);
            if (!fits) {
                continue;
            }
            Datetime seen = opened.get(r.Id);
            if (seen != null && (onScreen == null || seen > opened.get(onScreen.Id))) {
                onScreen = r;
            }
            if (r.Status__c == 'Draft') {
                if (draft == null || r.LastModifiedDate > draft.LastModifiedDate) {
                    draft = r;
                }
            } else if (returned == null || r.LastModifiedDate > returned.LastModifiedDate) {
                returned = r;
            }
        }
        Service_Request__c pick = onScreen != null ? onScreen : (draft != null ? draft : returned);
        if (pick == null && draftOnly != true) {
            throw new OnbException('None of your applications can be changed now: they are with the Authority.');
        }
        return pick;
    }

    /* ------------------------------------------------------------------ create a draft */

    public class DraftInput {
        public Id contactId;
        public Map<String, String> answers = new Map<String, String>();
        public String companyName;
        public Boolean confirmed = false;
        public String sessionId;
    }

    public class DraftResult {
        public Boolean success = false;
        public String message;
        public Id applicationId;
        public String requestNumber;
        public OnbSetupService.Recommendation setup;
    }

    public static List<DraftResult> createDrafts(List<DraftInput> inputs) {
        Set<Id> contactIds = new Set<Id>();
        for (DraftInput i : inputs) {
            contactIds.add(i.contactId);
        }
        Map<Id, Contact> contacts = OnbAccess.contacts(contactIds);
        // A draft started in the portal has no set-up answers yet: complete that one instead of starting another
        Map<Id, Service_Request__c> unanswered = OnbAccess.unansweredDrafts(contactIds);
        // one application at a time: an applicant with an open application cannot start another
        Map<Id, Service_Request__c> openApps = OnbAccess.openApplications(new Set<Id>(contactIds));
        Set<Id> startedNow = new Set<Id>();
        List<DraftResult> toComplete = new List<DraftResult>();
        List<DraftInput> completeInputs = new List<DraftInput>();
        List<Service_Request__c> completes = new List<Service_Request__c>();
        Map<Id, String> completeNames = new Map<Id, String>();

        List<DraftResult> results = new List<DraftResult>();
        List<DraftResult> toCreate = new List<DraftResult>();
        List<DraftInput> createInputs = new List<DraftInput>();
        List<Account> accounts = new List<Account>();
        List<Service_Request__c> requests = new List<Service_Request__c>();
        List<Agent_Action_Audit__c> audits = new List<Agent_Action_Audit__c>();

        for (DraftInput inp : inputs) {
            DraftResult res = new DraftResult();
            results.add(res);
            Contact c = contacts.get(inp.contactId);
            if (c == null) {
                res.message = 'No verified applicant is set for this conversation.';
                continue;
            }
            if (inp.confirmed != true) {
                res.message = 'The applicant has not confirmed that the draft should be created.';
                audits.add(OnbAuditService.entry('CreateDraftApplication', null, c.Id, inp.sessionId, 'Rejected', res.message));
                continue;
            }
            OnbSetupService.Recommendation rec = OnbSetupService.evaluate(inp.answers);
            res.setup = rec;
            if (!rec.complete) {
                List<String> open = new List<String>();
                for (OnbSetupService.DriverQuestion q : rec.missingQuestions) {
                    open.add(q.title);
                }
                res.message = 'Answer the remaining setup questions first: ' + String.join(open, '; ');
                continue;
            }
            String name = String.isNotBlank(inp.companyName) ? inp.companyName.trim().left(255) : 'Draft company (' + c.LastName + ')';
            Service_Request__c open = unanswered.remove(c.Id);
            if (open != null) {
                Map<String, Object> data = OnbData.read(open.Application_Data__c);
                data.putAll(draftData(rec));
                if (String.isNotBlank(inp.companyName) && OnbRules.isBlank(data.get('name1En'))) {
                    data.put('name1En', inp.companyName.trim().left(255));
                }
                completes.add(
                    new Service_Request__c(
                        Id = open.Id,
                        Entity_Type__c = rec.answers.get('entity'),
                        Holders__c = rec.answers.get('holders'),
                        Facility__c = rec.answers.get('facility'),
                        Regulated__c = rec.answers.get('regulated'),
                        Application_Data__c = JSON.serialize(data)
                    )
                );
                completeNames.put(open.Id, open.Name);
                toComplete.add(res);
                completeInputs.add(inp);
                startedNow.add(c.Id);
                continue;
            }
            Service_Request__c current = openApps.get(c.Id);
            if (current != null || startedNow.contains(c.Id)) { // includes a portal draft another input of this call completes
                res.message = current != null ? OnbAccess.oneAtATime(current) : 'Only one application can be started at a time.';
                audits.add(OnbAuditService.entry('CreateDraftApplication', current == null ? null : current.Id, c.Id, inp.sessionId, 'Rejected', res.message));
                continue;
            }
            startedNow.add(c.Id);
            accounts.add(new Account(Name = name, Description = 'Created from an onboarding draft.'));
            requests.add(
                new Service_Request__c(
                    Service_Code__c = SERVICE_CODE,
                    Status__c = 'Draft',
                    Applicant__c = c.Id,
                    Entity_Type__c = rec.answers.get('entity'),
                    Holders__c = rec.answers.get('holders'),
                    Facility__c = rec.answers.get('facility'),
                    Regulated__c = rec.answers.get('regulated'),
                    Name_Approval_Status__c = 'None',
                    Application_Data__c = JSON.serialize(draftData(rec, inp.companyName))
                )
            );
            toCreate.add(res);
            createInputs.add(inp);
        }

        if (!requests.isEmpty()) {
            Savepoint sp = Database.setSavepoint();
            try {
                OnbDml.insertChecked(accounts);
                for (Integer i = 0; i < requests.size(); i++) {
                    requests[i].Account__c = accounts[i].Id;
                }
                OnbDml.insertChecked(requests);
            } catch (Exception e) {
                Database.rollback(sp); // no orphan accounts when the requests cannot be saved
                if (e instanceof OnbException) {
                    throw e;
                }
                throw new OnbException('The draft could not be saved: ' + e.getMessage(), e);
            }
            Set<Id> newIds = new Map<Id, Service_Request__c>(requests).keySet();
            Map<Id, Service_Request__c> saved = new Map<Id, Service_Request__c>(
                [SELECT Id, Name FROM Service_Request__c WHERE Id IN :newIds WITH SYSTEM_MODE]
            );
            Map<Id, String> events = new Map<Id, String>();
            for (Integer i = 0; i < requests.size(); i++) {
                DraftResult res = toCreate[i];
                res.success = true;
                res.applicationId = requests[i].Id;
                res.requestNumber = saved.get(requests[i].Id).Name;
                res.message = 'Draft ' + res.requestNumber + ' created.';
                events.put(requests[i].Id, OnbEvents.DRAFT_CREATED);
                audits.add(
                    OnbAuditService.withChange(
                        OnbAuditService.entry('CreateDraftApplication', requests[i].Id, createInputs[i].contactId, createInputs[i].sessionId, 'Success', res.message),
                        null,
                        res.setup.answers
                    )
                );
            }
            OnbEvents.publish(events);
        }

        if (!completes.isEmpty()) {
            OnbDml.updateChecked(completes);
            Map<Id, String> events = new Map<Id, String>();
            for (Integer i = 0; i < completes.size(); i++) {
                DraftResult res = toComplete[i];
                res.success = true;
                res.applicationId = completes[i].Id;
                res.requestNumber = completeNames.get(completes[i].Id);
                res.message = 'Set-up answers saved on your draft ' + res.requestNumber + '.';
                events.put(completes[i].Id, OnbEvents.FIELDS_UPDATED);
                audits.add(
                    OnbAuditService.withChange(
                        OnbAuditService.entry('CreateDraftApplication', completes[i].Id, completeInputs[i].contactId, completeInputs[i].sessionId, 'Success', res.message),
                        null,
                        res.setup.answers
                    )
                );
            }
            OnbEvents.publish(events);
        }
        OnbAuditService.save(audits);
        return results;
    }

    private static Map<String, Object> draftData(OnbSetupService.Recommendation rec) {
        return draftData(rec, null);
    }

    /** The answers JSON of a new draft; the working company name becomes proposed name 1, as the form shows it. */
    private static Map<String, Object> draftData(OnbSetupService.Recommendation rec, String companyName) {
        Map<String, Object> data = new Map<String, Object>();
        for (String k : rec.answers.keySet()) {
            data.put(k, rec.answers.get(k));
        }
        data.put('legalEntity', rec.legalForm);
        if (String.isNotBlank(companyName) && rec.nameApprovalRequired) {
            data.put('name1En', companyName.trim().left(120));
        }
        return data;
    }

    /* ------------------------------------------------------------------ update answers */

    public class UpdateInput {
        public Id contactId;
        public Id applicationId;
        public Map<String, Object> changes = new Map<String, Object>();
        public Boolean confirmed = false;
        public String sessionId;
    }

    public class FieldOutcome {
        public String field;
        public String label;
        public Object oldValue;
        public Object newValue;
        public String reason;
    }

    public class UpdateResult {
        public Boolean success = false;
        public String message;
        public List<FieldOutcome> applied = new List<FieldOutcome>();
        public List<FieldOutcome> rejected = new List<FieldOutcome>();
        public OnbReadinessService.Result readiness;
    }

    public static List<UpdateResult> updateFields(List<UpdateInput> inputs) {
        Set<Id> contactIds = new Set<Id>();
        Set<Id> requestIds = new Set<Id>();
        for (UpdateInput i : inputs) {
            contactIds.add(i.contactId);
            requestIds.add(i.applicationId);
        }
        Set<String> allowed = OnbAccess.accessiblePairs(contactIds, requestIds);
        Set<Id> okIds = new Set<Id>();
        for (UpdateInput i : inputs) {
            if (allowed.contains(OnbAccess.key(i.contactId, i.applicationId))) {
                okIds.add(i.applicationId);
            }
        }
        Map<Id, Service_Request__c> recs = new Map<Id, Service_Request__c>(OnbApplicationSelector.byIds(okIds));
        Map<Id, Set<String>> returnedFields = returnedFieldTargets(okIds);
        Map<String, Onb_Field_Rule__mdt> rules = OnbConfig.fieldRulesByName();

        List<UpdateResult> results = new List<UpdateResult>();
        Map<Id, Service_Request__c> toSave = new Map<Id, Service_Request__c>();
        List<Agent_Action_Audit__c> audits = new List<Agent_Action_Audit__c>();

        for (UpdateInput inp : inputs) {
            UpdateResult res = new UpdateResult();
            results.add(res);
            Service_Request__c r = recs.get(inp.applicationId);
            if (r == null || !allowed.contains(OnbAccess.key(inp.contactId, inp.applicationId))) {
                res.message = OnbAccess.NOT_FOUND;
                continue;
            }
            if (inp.confirmed != true) {
                res.message = 'The applicant has not confirmed these changes.';
                audits.add(OnbAuditService.entry('UpdateApplicationFields', r.Id, inp.contactId, inp.sessionId, 'Rejected', res.message));
                continue;
            }
            if (inp.changes == null || inp.changes.isEmpty()) {
                res.message = 'No changes were given.';
                continue;
            }
            Map<String, Object> data = OnbData.read(r.Application_Data__c);
            Map<String, Object> ctx = OnbData.context(r);
            Set<String> editable = editableFields(r, returnedFields.get(r.Id), rules.values());
            Map<String, Object> before = new Map<String, Object>();
            Map<String, Object> after = new Map<String, Object>();
            Service_Request__c upd = new Service_Request__c(Id = r.Id);
            applySetupAnswers(r, inp.changes, data, ctx, upd, res, before, after);

            for (String fieldName : inp.changes.keySet()) {
                if (SETUP_FIELDS.containsKey(fieldName)) {
                    continue; // handled above
                }
                Onb_Field_Rule__mdt rule = rules.get(fieldName);
                FieldOutcome fo = new FieldOutcome();
                fo.field = fieldName;
                fo.label = rule == null ? fieldName : rule.Label__c;
                fo.oldValue = data.get(fieldName);
                OnbFieldValidator.FieldCheck chk = OnbFieldValidator.check(rule, inp.changes.get(fieldName));
                fo.reason = lockReason(r, rule, fieldName, editable, ctx);
                if (fo.reason == null) {
                    fo.reason = chk.error;
                }
                if (fo.reason != null) {
                    res.rejected.add(fo);
                    continue;
                }
                fo.newValue = chk.value;
                data.put(fieldName, chk.value);
                ctx.put(fieldName, chk.value);
                before.put(fieldName, fo.oldValue);
                after.put(fieldName, chk.value);
                res.applied.add(fo);
                if (fieldName == 'contactMobile') {
                    splitDialCode(data, before, after); // the portal form keeps the country code in its own field
                }
            }

            if (!res.applied.isEmpty()) {
                r.Application_Data__c = JSON.serialize(data);
                upd.Application_Data__c = r.Application_Data__c;
                toSave.put(r.Id, upd);
                audits.add(
                    OnbAuditService.withChange(
                        OnbAuditService.entry('UpdateApplicationFields', r.Id, inp.contactId, inp.sessionId, 'Success', res.applied.size() + ' field(s) saved'),
                        before,
                        after
                    )
                );
            }
            res.success = !res.applied.isEmpty();
            res.message = res.applied.size() + ' change(s) saved, ' + res.rejected.size() + ' not saved.';
        }

        OnbDml.updateChecked(toSave.values());
        Map<Id, String> events = new Map<Id, String>();
        for (Id id : toSave.keySet()) {
            events.put(id, OnbEvents.FIELDS_UPDATED);
        }
        OnbEvents.publish(events);
        OnbAuditService.save(audits);

        Map<Id, OnbReadinessService.Result> readiness = OnbReadinessService.evaluate(recs.values());
        for (Integer i = 0; i < inputs.size(); i++) {
            if (recs.containsKey(inputs[i].applicationId) && results[i].message != OnbAccess.NOT_FOUND) {
                results[i].readiness = readiness.get(inputs[i].applicationId);
            }
        }
        return results;
    }

    /**
     * Set-up answers (entity, holders, facility, regulated) in the changes: allowed on a draft only, checked against the
     * set-up questions (a label becomes its code). The record fields, the answers JSON and the legal form follow; answers
     * that no longer apply after a change (for example owners for a branch) are cleared.
     */
    private static void applySetupAnswers(
        Service_Request__c r, Map<String, Object> changes, Map<String, Object> data, Map<String, Object> ctx,
        Service_Request__c upd, UpdateResult res, Map<String, Object> before, Map<String, Object> after
    ) {
        Map<String, String> given = new Map<String, String>();
        for (String k : changes.keySet()) {
            if (SETUP_FIELDS.containsKey(k)) {
                given.put(k, OnbRules.text(changes.get(k)));
            }
        }
        if (given.isEmpty()) {
            return;
        }
        if (r.Status__c != 'Draft') {
            for (String k : given.keySet()) {
                res.rejected.add(setupOutcome(k, r.get(SETUP_FIELDS.get(k)), null, 'Set-up answers can only be changed while the application is a draft.'));
            }
            return;
        }
        Map<String, String> answers = new Map<String, String>();
        for (String k : SETUP_FIELDS.keySet()) {
            String v = given.containsKey(k) ? given.get(k) : (String) r.get(SETUP_FIELDS.get(k));
            if (String.isNotBlank(v)) {
                answers.put(k, v);
            }
        }
        OnbSetupService.Recommendation rec = OnbSetupService.evaluate(answers);
        Boolean anyApplied = false;
        Set<String> refused = new Set<String>();
        for (String k : given.keySet()) {
            String code = rec.answers.get(k);
            if (code == null) {
                refused.add(k);
                String reason = String.isBlank(given.get(k))
                    ? 'A set-up answer cannot be cleared; choose one of the options.'
                    : '"' + given.get(k) + '" is not one of the options for this set-up question, or the question does not apply.';
                res.rejected.add(setupOutcome(k, r.get(SETUP_FIELDS.get(k)), given.get(k), reason));
                continue;
            }
            anyApplied = true;
            res.applied.add(setupOutcome(k, r.get(SETUP_FIELDS.get(k)), code, null));
        }
        if (!anyApplied) {
            return;
        }
        if (!refused.isEmpty()) { // keep the stored answer where the new one was refused, and work out the rest again
            for (String k : refused) {
                String old = (String) r.get(SETUP_FIELDS.get(k));
                if (String.isNotBlank(old)) {
                    answers.put(k, old);
                } else {
                    answers.remove(k);
                }
            }
            rec = OnbSetupService.evaluate(answers);
        }
        for (String k : SETUP_FIELDS.keySet()) {
            String code = rec.answers.get(k); // null when the question no longer applies
            Object old = r.get(SETUP_FIELDS.get(k));
            if (old != code) {
                before.put(k, old);
                after.put(k, code);
            }
            upd.put(SETUP_FIELDS.get(k), code);
            r.put(SETUP_FIELDS.get(k), code);
            if (code == null) {
                data.remove(k);
                ctx.remove(k);
            } else {
                data.put(k, code);
                ctx.put(k, code);
            }
        }
        if (rec.legalForm != null) {
            data.put('legalEntity', rec.legalForm);
            ctx.put('legalEntity', rec.legalForm);
        }
    }

    /** Country codes offered by the portal's phone field (c/onbServiceConfig DIAL), longest first */
    private static final List<String> DIAL_CODES = new List<String>{ '+971', '+966', '+886', '+91', '+44', '+1' };

    /**
     * The portal shows a mobile number as a country code (contactDial) and the number itself (digits only). A number
     * given with its country code ("+971 50 123 4567" or "00971...") is split the same way; one without keeps the
     * current country code.
     */
    @TestVisible
    private static void splitDialCode(Map<String, Object> data, Map<String, Object> before, Map<String, Object> after) {
        String raw = OnbRules.text(data.get('contactMobile'));
        if (raw == null) {
            return;
        }
        String s = raw.replaceAll('[\\s\\-()]', '');
        if (s.startsWith('00')) {
            s = '+' + s.substring(2);
        }
        if (!s.startsWith('+')) {
            data.put('contactMobile', s);
            after.put('contactMobile', s);
            return;
        }
        for (String code : DIAL_CODES) {
            if (s.startsWith(code)) {
                before.put('contactDial', data.get('contactDial'));
                data.put('contactDial', code);
                after.put('contactDial', code);
                String local = s.substring(code.length());
                data.put('contactMobile', local);
                after.put('contactMobile', local);
                return;
            }
        }
    }

    private static FieldOutcome setupOutcome(String key, Object oldValue, Object newValue, String reason) {
        FieldOutcome fo = new FieldOutcome();
        fo.field = key;
        fo.label = key;
        for (Onb_Driver__mdt d : OnbConfig.drivers()) { // the question's title as configured
            if (d.Driver_Key__c == key && String.isNotBlank(d.Title__c)) {
                fo.label = d.Title__c;
            }
        }
        fo.oldValue = oldValue;
        fo.newValue = newValue;
        fo.reason = reason;
        return fo;
    }

    /** Fields the applicant may change now; null when the application is with the Authority. */
    private static Set<String> editableFields(Service_Request__c r, Set<String> returnedTargets, List<Onb_Field_Rule__mdt> rules) {
        if (r.Status__c == 'Draft') {
            Set<String> out = new Set<String>();
            for (Onb_Field_Rule__mdt f : rules) {
                if (f.Agent_Editable__c) {
                    out.add(f.Field_Name__c);
                }
            }
            if (r.Name_Approval_Status__c == 'Submitted' || r.Name_Approval_Status__c == 'Approved') {
                out.removeAll(NAME_FIELDS);
            }
            return out;
        }
        if (RETURNED.contains(r.Status__c)) {
            return returnedTargets == null ? new Set<String>() : returnedTargets;
        }
        return null;
    }

    private static String lockReason(Service_Request__c r, Onb_Field_Rule__mdt rule, String fieldName, Set<String> editable, Map<String, Object> ctx) {
        if (rule == null) {
            return 'There is no field called "' + fieldName + '" on this application.';
        }
        if (!rule.Agent_Editable__c) {
            return 'This field is set automatically and cannot be changed here.';
        }
        if (editable == null) {
            return 'The application is with the Authority (status: ' + r.Status__c + '), so it cannot be changed now.';
        }
        if (!editable.contains(fieldName)) {
            if (RETURNED.contains(r.Status__c)) {
                return 'Only the items the Authority returned can be changed.';
            }
            return 'Proposed names are locked while they are with the Registrar or after approval.';
        }
        if (!OnbRules.matches(rule.When_Json__c, ctx)) {
            return 'This field does not apply to your application.';
        }
        return null;
    }

    /** Field names opened by the open review rounds: listed fields, or every field of a returned step. */
    private static Map<Id, Set<String>> returnedFieldTargets(Set<Id> requestIds) {
        Map<Id, Set<String>> out = new Map<Id, Set<String>>();
        Map<String, List<Onb_Field_Rule__mdt>> byStep = OnbConfig.fieldRulesByStep();
        for (Review_Round__c rr : OnbApplicationSelector.openRounds(requestIds)) {
            Set<String> fields = out.containsKey(rr.Service_Request__c) ? out.get(rr.Service_Request__c) : new Set<String>();
            for (Review_Item__c it : rr.Review_Items__r) {
                if (it.Scope__c == 'fields' && String.isNotBlank(it.Targets__c)) {
                    for (String t : it.Targets__c.split(',')) {
                        fields.add(t.trim());
                    }
                } else if (it.Scope__c == 'step' && byStep.containsKey(it.Step_Key__c)) {
                    for (Onb_Field_Rule__mdt f : byStep.get(it.Step_Key__c)) {
                        fields.add(f.Field_Name__c);
                    }
                }
            }
            out.put(rr.Service_Request__c, fields);
        }
        return out;
    }
}

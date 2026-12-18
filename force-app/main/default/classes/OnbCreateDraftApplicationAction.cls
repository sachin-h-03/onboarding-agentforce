/**
 * Agent action: saves the set-up answers the applicant confirmed.
 *
 * When the applicant already has a draft, the answers (and the working name) are saved on it - the one they last
 * opened in the portal - instead of starting a second application they did not ask for. A new draft is created only
 * when they have no draft, or when they explicitly asked for another application (startNew). An applicant has one
 * application at a time: a new draft is refused while they have one that is not cancelled, and the message says which.
 */
public with sharing class OnbCreateDraftApplicationAction {
    public class Request {
        @InvocableVariable(label='Contact Id' description='Verified contact id from the session. Never ask the user for it. May be empty: the contact of the messaging session is used.')
        public String contactId;
        @InvocableVariable(label='Answers JSON' description='The complete setup answers as a JSON object: entity, holders, facility, regulated.' required=true)
        public String answersJson;
        @InvocableVariable(label='Company Name' description='Working company name, if the applicant gave one.')
        public String companyName;
        @InvocableVariable(label='Confirmed' description='True only after the applicant explicitly confirmed the summary in this conversation.' required=true)
        public Boolean confirmed;
        @InvocableVariable(label='Session Id' description='Conversation session id, for the audit log.')
        public String sessionId;
        @InvocableVariable(
            label='Start New'
            description='True only when the applicant explicitly asked to start another, separate application. Otherwise false: the answers are saved on their current draft. Refused while they have an application that is not cancelled (one at a time).'
        )
        public Boolean startNew;
    }

    public class Result {
        @InvocableVariable(label='Success' description='True when the answers were saved, on the current draft or a new one.')
        public Boolean success = false;
        @InvocableVariable(label='Message' description='Short explanation, safe to repeat to the user.')
        public String message;
        @InvocableVariable(label='Application Id' description='Id of the draft the answers were saved on.')
        public String applicationId;
        @InvocableVariable(label='Request Number' description='Reference number of the draft, for example SR-00000012.')
        public String requestNumber;
    }

    @InvocableMethod(
        label='Create Draft Application'
        description='Saves confirmed set-up answers and the working name: on the applicant\'s current draft when they have one, otherwise on a new draft. Call only after the applicant has confirmed the summary.'
        category='Onboarding'
    )
    public static List<Result> run(List<Request> requests) {
        List<Result> results = new List<Result>();
        List<OnbApplicationService.DraftInput> inputs = new List<OnbApplicationService.DraftInput>();
        List<Integer> positions = new List<Integer>();
        for (Integer i = 0; i < requests.size(); i++) {
            Request req = requests[i];
            Result res = new Result();
            results.add(res);
            try {
                Id contactId = OnbActionSupport.contact(req.contactId, req.sessionId, 'CreateDraftApplication');
                if (req.startNew != true && saveOnCurrentDraft(contactId, req, res)) {
                    continue;
                }
                OnbApplicationService.DraftInput inp = new OnbApplicationService.DraftInput();
                inp.contactId = contactId;
                inp.answers = OnbActionSupport.stringMap(req.answersJson);
                inp.companyName = req.companyName;
                inp.confirmed = req.confirmed == true;
                inp.sessionId = req.sessionId;
                inputs.add(inp);
                positions.add(i);
            } catch (OnbException e) {
                res.message = e.getMessage();
            }
        }
        if (inputs.isEmpty()) {
            return results;
        }
        try {
            List<OnbApplicationService.DraftResult> created = OnbApplicationService.createDrafts(inputs);
            for (Integer j = 0; j < created.size(); j++) {
                Result res = results[positions[j]];
                res.success = created[j].success;
                res.message = created[j].message;
                res.applicationId = created[j].applicationId;
                res.requestNumber = created[j].requestNumber;
            }
        } catch (OnbException e) {
            for (Integer p : positions) {
                results[p].message = e.getMessage();
            }
        }
        return results;
    }

    /**
     * Saves the answers on the applicant's current draft when it already has set-up answers (a draft without them is
     * completed by createDrafts). False when there is no such draft and a draft must be created.
     */
    private static Boolean saveOnCurrentDraft(Id contactId, Request req, Result res) {
        Service_Request__c draft = OnbApplicationService.currentApplication(contactId, null, true);
        if (draft == null || String.isBlank(draft.Entity_Type__c)) {
            return false;
        }
        Map<String, Object> changes = new Map<String, Object>();
        Map<String, String> answers = OnbActionSupport.stringMap(req.answersJson);
        for (String k : answers.keySet()) {
            if (OnbApplicationService.SETUP_FIELDS.containsKey(k) && String.isNotBlank(answers.get(k))) {
                changes.put(k, answers.get(k));
            }
        }
        if (String.isNotBlank(req.companyName)) {
            changes.put('name1En', req.companyName.trim());
        }
        res.applicationId = draft.Id;
        res.requestNumber = draft.Name;
        if (changes.isEmpty()) {
            res.message = 'No set-up answers were given to save on ' + draft.Name + '.';
            return true;
        }
        OnbApplicationService.UpdateInput inp = new OnbApplicationService.UpdateInput();
        inp.contactId = contactId;
        inp.applicationId = draft.Id;
        inp.changes = changes;
        inp.confirmed = req.confirmed == true;
        inp.sessionId = req.sessionId;
        OnbApplicationService.UpdateResult u = OnbApplicationService.updateFields(new List<OnbApplicationService.UpdateInput>{ inp })[0];
        List<String> saved = new List<String>();
        List<String> notSaved = new List<String>();
        for (OnbApplicationService.FieldOutcome f : u.applied) {
            saved.add((String.isBlank(f.label) ? f.field : f.label) + ': ' + f.newValue);
        }
        for (OnbApplicationService.FieldOutcome f : u.rejected) {
            notSaved.add((String.isBlank(f.label) ? f.field : f.label) + (String.isBlank(f.reason) ? '' : ' (' + f.reason + ')'));
        }
        res.success = u.success || (u.rejected.isEmpty() && u.applied.isEmpty() && inp.confirmed);
        List<String> parts = new List<String>();
        if (!saved.isEmpty()) {
            parts.add('Saved on your current draft ' + draft.Name + ' (no new application was started): ' + String.join(saved, '; ') + '.');
        }
        if (!notSaved.isEmpty()) {
            parts.add('Not saved: ' + String.join(notSaved, '; ') + '.');
        }
        if (parts.isEmpty()) {
            parts.add(String.isBlank(u.message) ? 'Nothing changed on ' + draft.Name + '.' : u.message);
        }
        res.message = String.join(parts, ' ');
        return true;
    }
}
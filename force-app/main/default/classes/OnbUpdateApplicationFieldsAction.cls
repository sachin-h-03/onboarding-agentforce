/** Agent action: saves answers the applicant gave in the conversation, after they confirmed them. */
public with sharing class OnbUpdateApplicationFieldsAction {
    public class Request {
        @InvocableVariable(label='Contact Id' description='Verified contact id from the session. Never ask the user for it.' required=true)
        public String contactId;
        @InvocableVariable(label='Application Id' description='Id of the application, from Get My Applications.' required=true)
        public String applicationId;
        @InvocableVariable(
            label='Changes JSON'
            description='Fields to change as a JSON object of field name to value, for example {"name1En": "Falcon Trading", "contactEmail": "a@b.com"}. Use field names from the gaps.'
            required=true
        )
        public String changesJson;
        @InvocableVariable(label='Confirmed' description='True only after the applicant explicitly confirmed these exact values.' required=true)
        public Boolean confirmed;
        @InvocableVariable(label='Session Id' description='Conversation session id, for the audit log.')
        public String sessionId;
    }

    public class Result {
        @InvocableVariable(label='Success' description='True when at least one change was saved.')
        public Boolean success = false;
        @InvocableVariable(label='Message' description='Short explanation, safe to repeat to the user.')
        public String message;
        @InvocableVariable(label='Applied JSON' description='Saved changes: field, label, oldValue, newValue.')
        public String appliedJson;
        @InvocableVariable(label='Rejected JSON' description='Changes not saved: field, label, reason. Tell the user each reason.')
        public String rejectedJson;
        @InvocableVariable(label='Readiness Percent' description='Readiness after the changes.')
        public Integer percent;
        @InvocableVariable(label='Remaining Gaps JSON' description='Gaps that remain after the changes.')
        public String gapsJson;
    }

    @InvocableMethod(
        label='Update Application Fields'
        description='Saves confirmed answers to a draft or to the items the Authority returned for correction. Validates every value against the rules and reports what was saved and what was not.'
        category='Onboarding'
    )
    public static List<Result> run(List<Request> requests) {
        List<Result> results = new List<Result>();
        List<OnbApplicationService.UpdateInput> inputs = new List<OnbApplicationService.UpdateInput>();
        List<Integer> positions = new List<Integer>();
        for (Integer i = 0; i < requests.size(); i++) {
            Request req = requests[i];
            results.add(new Result());
            try {
                OnbApplicationService.UpdateInput inp = new OnbApplicationService.UpdateInput();
                inp.contactId = OnbActionSupport.contact(req.contactId);
                inp.applicationId = OnbActionSupport.toId(req.applicationId);
                inp.changes = OnbActionSupport.objectMap(req.changesJson);
                inp.confirmed = req.confirmed == true;
                inp.sessionId = req.sessionId;
                if (inp.applicationId == null) {
                    throw new OnbException(OnbAccess.NOT_FOUND);
                }
                inputs.add(inp);
                positions.add(i);
            } catch (OnbException e) {
                results[i].message = e.getMessage();
            }
        }
        if (inputs.isEmpty()) {
            return results;
        }
        try {
            List<OnbApplicationService.UpdateResult> updated = OnbApplicationService.updateFields(inputs);
            for (Integer j = 0; j < updated.size(); j++) {
                OnbApplicationService.UpdateResult u = updated[j];
                Result res = results[positions[j]];
                res.success = u.success;
                res.message = u.message;
                res.appliedJson = OnbActionSupport.toJson(u.applied);
                res.rejectedJson = OnbActionSupport.toJson(u.rejected);
                if (u.readiness != null) {
                    res.percent = u.readiness.percent;
                    res.gapsJson = OnbActionSupport.toJson(u.readiness.gaps);
                }
            }
        } catch (OnbException e) {
            for (Integer p : positions) {
                results[p].message = e.getMessage();
            }
        }
        return results;
    }
}
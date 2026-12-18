/** Agent action: how ready a draft is to submit, and the gaps that remain, step by step. */
public with sharing class OnbGetApplicationReadinessAction {
    public class Request {
        @InvocableVariable(label='Contact Id' description='Verified contact id from the session. Never ask the user for it. May be empty: the contact of the messaging session is used.')
        public String contactId;
        @InvocableVariable(label='Session Id' description='Messaging session id (RoutableId) from the session. Identifies the applicant when no contact id is given.')
        public String sessionId;
        @InvocableVariable(label='Application Id' description='Id of the application, from Get My Applications.' required=true)
        public String applicationId;
    }

    public class Result {
        @InvocableVariable(label='Success' description='True when the application was found and checked.')
        public Boolean success = false;
        @InvocableVariable(label='Message' description='Short explanation, safe to repeat to the user.')
        public String message;
        @InvocableVariable(label='Status' description='Current status of the application.')
        public String status;
        @InvocableVariable(label='Readiness Percent' description='Share of applicable steps that are complete.')
        public Integer percent;
        @InvocableVariable(label='Ready To Submit' description='True when no gaps remain.')
        public Boolean readyToSubmit = false;
        @InvocableVariable(label='Next Step' description='Title of the first step with gaps.')
        public String nextStep;
        @InvocableVariable(label='Gaps JSON' description='List of gaps: stepTitle, code, message, fieldName, actionable. Explain these; do not add others.')
        public String gapsJson;
    }

    @InvocableMethod(
        label='Get Application Readiness'
        description='Checks a draft application against the rules and returns the readiness percentage and every remaining gap with the step it belongs to.'
        category='Onboarding'
    )
    public static List<Result> run(List<Request> requests) {
        List<Result> results = new List<Result>();
        Map<Integer, Id> contactByIndex = new Map<Integer, Id>();
        Map<Integer, Id> appByIndex = new Map<Integer, Id>();
        for (Integer i = 0; i < requests.size(); i++) {
            results.add(new Result());
            try {
                contactByIndex.put(i, OnbActionSupport.contact(requests[i].contactId, requests[i].sessionId, 'GetApplicationReadiness'));
                appByIndex.put(i, OnbActionSupport.toId(requests[i].applicationId));
            } catch (OnbException e) {
                results[i].message = e.getMessage();
            }
        }
        Set<String> allowed = OnbAccess.accessiblePairs(new Set<Id>(contactByIndex.values()), new Set<Id>(appByIndex.values()));
        Set<Id> okIds = new Set<Id>();
        for (Integer i : contactByIndex.keySet()) {
            if (allowed.contains(OnbAccess.key(contactByIndex.get(i), appByIndex.get(i)))) {
                okIds.add(appByIndex.get(i));
            }
        }
        Map<Id, Service_Request__c> recs = new Map<Id, Service_Request__c>(OnbApplicationSelector.byIds(okIds));
        Map<Id, OnbReadinessService.Result> readiness = OnbReadinessService.evaluate(recs.values());

        for (Integer i : contactByIndex.keySet()) {
            Result res = results[i];
            Id appId = appByIndex.get(i);
            if (!allowed.contains(OnbAccess.key(contactByIndex.get(i), appId)) || !recs.containsKey(appId)) {
                res.message = OnbAccess.NOT_FOUND;
                continue;
            }
            OnbReadinessService.Result rd = readiness.get(appId);
            res.success = true;
            res.status = recs.get(appId).Status__c;
            res.percent = rd.percent;
            res.readyToSubmit = rd.readyToSubmit;
            res.nextStep = rd.nextStepTitle;
            res.gapsJson = OnbActionSupport.toJson(rd.gaps);
            res.message = res.status != 'Draft'
                ? 'The application has been submitted (status: ' + res.status + '); readiness applies to drafts.'
                : (rd.readyToSubmit ? 'Everything is complete; the application can be submitted.' : rd.gaps.size() + ' item(s) still need attention.');
        }
        return results;
    }
}
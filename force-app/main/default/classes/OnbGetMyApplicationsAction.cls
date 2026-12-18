/** Agent action: the applications the verified applicant can act on, with status and what is needed next. */
public with sharing class OnbGetMyApplicationsAction {
    public class Request {
        @InvocableVariable(label='Contact Id' description='Verified contact id from the session. Never ask the user for it. May be empty: the contact of the messaging session is used.')
        public String contactId;
        @InvocableVariable(label='Session Id' description='Messaging session id (RoutableId) from the session. Identifies the applicant when no contact id is given.')
        public String sessionId;
    }

    public class Result {
        @InvocableVariable(label='Success' description='True when the list was read.')
        public Boolean success = false;
        @InvocableVariable(label='Message' description='Short explanation, safe to repeat to the user.')
        public String message;
        @InvocableVariable(label='Application Count' description='How many applications were found.')
        public Integer applicationCount = 0;
        @InvocableVariable(label='Applications JSON' description='List of applications: applicationId, requestNumber, companyName, status, legalForm, readinessPercent, nextStep, actionNeeded, dueDate.')
        public String applicationsJson;
    }

    @InvocableMethod(
        label='Get My Applications'
        description='Lists the company setup applications of the verified applicant, newest first, with status, readiness and whether action is needed.'
        category='Onboarding'
    )
    public static List<Result> run(List<Request> requests) {
        List<Result> results = new List<Result>();
        Map<Integer, Id> contactByIndex = new Map<Integer, Id>();
        for (Integer i = 0; i < requests.size(); i++) {
            Result res = new Result();
            results.add(res);
            try {
                contactByIndex.put(i, OnbActionSupport.contact(requests[i].contactId, requests[i].sessionId, 'GetMyApplications'));
            } catch (OnbException e) {
                res.message = e.getMessage();
            }
        }
        Map<Id, List<OnbApplicationService.ApplicationSummary>> byContact = OnbApplicationService.listForContacts(
            new Set<Id>(contactByIndex.values())
        );
        for (Integer i : contactByIndex.keySet()) {
            List<OnbApplicationService.ApplicationSummary> rows = byContact.get(contactByIndex.get(i));
            Result res = results[i];
            res.success = true;
            res.applicationCount = rows.size();
            res.applicationsJson = OnbActionSupport.toJson(rows);
            res.message = rows.isEmpty() ? 'You have no applications yet.' : rows.size() + ' application(s) found.';
        }
        return results;
    }
}
/** Agent action: what the Authority returned on an application, item by item, with the deadline. */
public with sharing class OnbGetOpenReturnItemsAction {
    public class Request {
        @InvocableVariable(label='Contact Id' description='Verified contact id from the session. Never ask the user for it. May be empty: the contact of the messaging session is used.')
        public String contactId;
        @InvocableVariable(label='Session Id' description='Messaging session id (RoutableId) from the session. Identifies the applicant when no contact id is given.')
        public String sessionId;
        @InvocableVariable(label='Application Id' description='Id of the application, from Get My Applications.' required=true)
        public String applicationId;
    }

    public class Result {
        @InvocableVariable(label='Success' description='True when the application was found.')
        public Boolean success = false;
        @InvocableVariable(label='Message' description='Short explanation, safe to repeat to the user.')
        public String message;
        @InvocableVariable(label='Has Open Return' description='True when the Authority has an open request for documents or corrections.')
        public Boolean hasOpenReturn = false;
        @InvocableVariable(label='Due Date' description='Date by which the applicant must respond.')
        public Date dueDate;
        @InvocableVariable(label='Return JSON' description='The open round: roundType, team, summary, daysLeft and items (stepTitle, title, officerComment, targetLabels, outcome).')
        public String returnJson;
    }

    @InvocableMethod(
        label='Get Open Return Items'
        description='Explains what the Authority asked the applicant to correct or provide, item by item, with the officer comments and the deadline.'
        category='Onboarding'
    )
    public static List<Result> run(List<Request> requests) {
        List<Result> results = new List<Result>();
        Map<Integer, Id> contactByIndex = new Map<Integer, Id>();
        Map<Integer, Id> appByIndex = new Map<Integer, Id>();
        for (Integer i = 0; i < requests.size(); i++) {
            results.add(new Result());
            try {
                contactByIndex.put(i, OnbActionSupport.contact(requests[i].contactId, requests[i].sessionId, 'GetOpenReturnItems'));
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
        Map<Id, OnbReturnService.ReturnRound> rounds = OnbReturnService.openRounds(okIds);
        for (Integer i : contactByIndex.keySet()) {
            Result res = results[i];
            Id appId = appByIndex.get(i);
            if (!okIds.contains(appId)) {
                res.message = OnbAccess.NOT_FOUND;
                continue;
            }
            OnbReturnService.ReturnRound round = rounds.get(appId);
            res.success = true;
            res.hasOpenReturn = round.open;
            if (round.open) {
                res.dueDate = round.dueDate;
                res.returnJson = OnbActionSupport.toJson(round);
                res.message = round.items.size() + ' item(s) returned' + (round.dueDate == null ? '.' : ', due ' + round.dueDate.format() + '.');
            } else {
                res.message = 'Nothing is waiting on you for this application.';
            }
        }
        return results;
    }
}
/** Publishes Application_Event__e after commit, to start Flows, the document pipeline and nudges. */
public without sharing class OnbEvents {
    public static final String DRAFT_CREATED = 'DraftCreated';
    public static final String FIELDS_UPDATED = 'FieldsUpdated';

    public static void publish(Map<Id, String> eventTypeByRequest) {
        List<Application_Event__e> events = new List<Application_Event__e>();
        for (Id requestId : eventTypeByRequest.keySet()) {
            events.add(new Application_Event__e(Request_Id__c = requestId, Event_Type__c = eventTypeByRequest.get(requestId)));
        }
        if (!events.isEmpty()) {
            EventBus.publish(events);
        }
    }
}

/**
 * Application_Event__e subscriber for the AI work (OnbApplicationEventTrigger). Each event names one piece of work:
 *   DocumentUploaded  Detail__c = Application_Document__c id    -> read the document (P4)
 *   ItemsReturned     Detail__c = Review_Round__c id            -> explain every returned item in English (P6)
 *   ExplainRequested  Detail__c = Review_Item__c id + '|' + lang -> explain one item in that language (P6)
 * The work is queued (callouts are not allowed in the trigger itself) and runs as the subscriber's user.
 */
public without sharing class OnbAiEvents {
    public static final String DOCUMENT_UPLOADED = 'DocumentUploaded';
    public static final String ITEMS_RETURNED = 'ItemsReturned';
    public static final String EXPLAIN_REQUESTED = 'ExplainRequested';

    public static void publish(Id requestId, String type, String detail) {
        EventBus.publish(new Application_Event__e(Request_Id__c = requestId, Event_Type__c = type, Detail__c = detail));
    }

    public static void handle(List<Application_Event__e> events) {
        Set<Id> docs = new Set<Id>();
        Set<Id> rounds = new Set<Id>();
        Map<String, Set<Id>> itemsByLang = new Map<String, Set<Id>>();
        for (Application_Event__e e : events) {
            try {
                if (e.Event_Type__c == DOCUMENT_UPLOADED) {
                    docs.add(Id.valueOf(e.Detail__c));
                } else if (e.Event_Type__c == ITEMS_RETURNED) {
                    rounds.add(Id.valueOf(e.Detail__c));
                } else if (e.Event_Type__c == EXPLAIN_REQUESTED) {
                    String lang = e.Detail__c.substringAfter('|');
                    if (!itemsByLang.containsKey(lang)) {
                        itemsByLang.put(lang, new Set<Id>());
                    }
                    itemsByLang.get(lang).add(Id.valueOf(e.Detail__c.substringBefore('|')));
                }
            } catch (Exception ex) {
                System.debug(LoggingLevel.WARN, 'Ignored application event ' + e.Event_Type__c + ' ' + e.Detail__c + ': ' + ex.getMessage());
            }
        }
        if (!docs.isEmpty()) {
            System.enqueueJob(new OnbAiJob(OnbAiJob.READ_DOCUMENTS, docs, null));
        }
        if (!rounds.isEmpty()) {
            System.enqueueJob(new OnbAiJob(OnbAiJob.EXPLAIN_ITEMS, OnbReturnExplainer.itemsOfRounds(rounds), 'en'));
        }
        for (String lang : itemsByLang.keySet()) {
            System.enqueueJob(new OnbAiJob(OnbAiJob.EXPLAIN_ITEMS, itemsByLang.get(lang), lang));
        }
    }
}

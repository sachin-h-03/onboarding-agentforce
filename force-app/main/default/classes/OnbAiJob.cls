/**
 * Background AI work started by Application_Event__e (OnbAiEvents): reading uploaded documents (P4) and explaining
 * returned items (P6). Runs as the user set in the trigger's PlatformEventSubscriberConfig - an internal user allowed to
 * run prompt templates - so applicants never call the model themselves.
 */
public without sharing class OnbAiJob implements Queueable, Database.AllowsCallouts {
    public static final String READ_DOCUMENTS = 'read-documents';
    public static final String EXPLAIN_ITEMS = 'explain-items';

    private final String kind;
    private final Set<Id> ids;
    private final String lang;

    public OnbAiJob(String kind, Set<Id> ids, String lang) {
        this.kind = kind;
        this.ids = ids;
        this.lang = lang;
    }

    public void execute(QueueableContext ctx) {
        if (kind == READ_DOCUMENTS) {
            OnbDocumentReader.read(ids);
        } else if (kind == EXPLAIN_ITEMS) {
            OnbReturnExplainer.explain(ids, lang);
        }
    }
}

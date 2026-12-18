/**
 * Plain-language explanations of returned items for the applicant (P6): "why was this returned and what do I do?".
 *
 * Written once per item and language with the prompt template Onb_Explain_Return_Item and kept on the item
 * (Review_Item__c.Ai_Explanation__c: { "en": { summary, steps[], generatedAt }, "ar": {...} }), so the portal shows it
 * instantly and every applicant sees the same text for the same item. English is written as soon as the officer returns
 * the items (OnbOfficerController -> ItemsReturned event); another language when the applicant first asks for it.
 *
 * Runs in OnbAiJob as the event subscriber's user. The officer's comment stays the authority: the explanation may
 * only restate and expand it, never add new requirements (the template says so, and the portal shows both).
 */
public without sharing class OnbReturnExplainer {
    public static final Set<String> LANGS = new Set<String>{ 'en', 'ar' };

    /** Items of a round that have no explanation in the language yet. */
    public static Set<Id> itemsOfRounds(Set<Id> roundIds) {
        return new Map<Id, Review_Item__c>([SELECT Id FROM Review_Item__c WHERE Review_Round__c IN :roundIds]).keySet();
    }

    /** Writes the explanations still missing for the items in the language. Model calls first, then one update. */
    public static void explain(Set<Id> itemIds, String lang) {
        lang = LANGS.contains(lang) ? lang : 'en';
        List<Review_Item__c> items = [
            SELECT Id, Item_Key__c, Step_Key__c, Scope__c, Title__c, Comment__c, Item_Json__c, Ai_Explanation__c,
                Review_Round__r.Service_Request__c, Review_Round__r.Service_Request__r.Application_Data__c,
                Review_Round__r.Due_Date__c, Review_Round__r.Team__c
            FROM Review_Item__c
            WHERE Id IN :itemIds
        ];
        Map<String, Onb_Step__mdt> steps = OnbConfig.stepsByKey();
        List<Review_Item__c> upd = new List<Review_Item__c>();
        List<Agent_Action_Audit__c> audit = new List<Agent_Action_Audit__c>();
        for (Review_Item__c it : items) {
            Map<String, Object> stored = OnbAi.obj(OnbDocumentReader.parseQuietly(it.Ai_Explanation__c));
            if (stored.containsKey(lang)) {
                continue;
            }
            Map<String, Object> data = OnbData.read(it.Review_Round__r.Service_Request__r.Application_Data__c);
            Onb_Step__mdt st = steps.get(it.Step_Key__c);
            Map<String, Object> entry;
            try {
                Map<String, Object> ans = OnbAi.json(OnbAi.EXPLAIN_ITEM, new Map<String, Object>{
                    'item' => 'Section of the application: ' + (st == null ? it.Step_Key__c : st.Title__c)
                        + '\nReturned item: ' + it.Title__c
                        + '\nCorrection due by: ' + (it.Review_Round__r.Due_Date__c == null ? 'not set' : String.valueOf(it.Review_Round__r.Due_Date__c)),
                    'officerComment' => it.Comment__c,
                    'submitted' => submitted(it, data),
                    'language' => lang == 'ar' ? 'Arabic (العربية), Modern Standard Arabic' : 'English'
                });
                String summary = OnbAi.text(ans.get('summary'));
                if (String.isBlank(summary)) {
                    throw new OnbException('No explanation was written.');
                }
                entry = new Map<String, Object>{
                    'summary' => summary,
                    'steps' => OnbAi.texts(ans.get('steps')),
                    'generatedAt' => System.now().formatGmt('yyyy-MM-dd\'T\'HH:mm:ss\'Z\'')
                };
            } catch (Exception e) {
                Agent_Action_Audit__c a = OnbAuditService.entry('AiExplainReturnItem', it.Review_Round__r.Service_Request__c, null, null, 'Error', e.getMessage());
                a.Channel__c = 'System';
                a.Record_Id__c = it.Id;
                audit.add(a);
                continue;
            }
            stored.put(lang, entry);
            upd.add(new Review_Item__c(Id = it.Id, Ai_Explanation__c = JSON.serialize(stored).left(32768)));
            Agent_Action_Audit__c a = OnbAuditService.entry('AiExplainReturnItem', it.Review_Round__r.Service_Request__c, null, null, 'Success', ('Explained "' + it.Title__c + '" (' + lang + ')'));
            a.Channel__c = 'System';
            a.Record_Id__c = it.Id;
            audit.add(a);
        }
        if (!upd.isEmpty()) {
            update upd;
        }
        OnbAuditService.save(audit);
    }

    /** What the applicant had submitted for the item: the returned fields' values, the record's values, the files. */
    @TestVisible
    private static String submitted(Review_Item__c it, Map<String, Object> data) {
        Map<String, Object> req = OnbAi.obj(OnbDocumentReader.parseQuietly(it.Item_Json__c));
        Map<String, String> labels = new Map<String, String>();
        for (Onb_Field_Rule__mdt fr : OnbConfig.allFieldRules()) {
            if (String.isNotBlank(fr.Label__c) && !labels.containsKey(fr.Field_Name__c)) {
                labels.put(fr.Field_Name__c, fr.Label__c);
            }
        }
        List<String> lines = new List<String>();
        for (String f : OnbAi.texts(req.get('fields'))) {
            Object v = data.get(f);
            if (req.get('record') == null) {
                String label = labels.containsKey(f) ? labels.get(f) : f;
                lines.add(label + ': ' + (v == null ? '(empty)' : String.valueOf(v instanceof String ? v : JSON.serialize(v)).left(300)));
            }
        }
        Map<String, Object> rec = OnbAi.obj(req.get('record'));
        if (!rec.isEmpty()) {
            lines.add('Record: ' + OnbAi.text(rec.get('name')) + (rec.get('kindLabel') == null ? '' : ' (' + rec.get('kindLabel') + ')'));
            if (!OnbAi.texts(req.get('fields')).isEmpty()) {
                List<String> named = new List<String>();
                for (String f : OnbAi.texts(req.get('fields'))) {
                    named.add(labels.containsKey(f) ? labels.get(f) : f);
                }
                lines.add('Fields to correct on that record: ' + String.join(named, ', '));
            }
        }
        Map<String, Object> uploads = OnbAi.obj(data.get('uploads'));
        for (String d : OnbAi.texts(req.get('docs'))) {
            List<String> names = new List<String>();
            for (Object f : OnbAi.items(uploads.get(d))) {
                names.add(OnbAi.text(OnbAi.obj(f).get('name')));
            }
            lines.add('Document ' + d + ': ' + (names.isEmpty() ? 'no file' : String.join(names, ', ')));
        }
        return lines.isEmpty() ? 'The whole section was returned.' : String.join(lines, '\n');
    }
}

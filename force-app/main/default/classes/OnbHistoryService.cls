/**
 * The timeline of a service request (Application_History__c): submitted, returned, resubmitted, approved, payments.
 *
 * The portal and the back-office review keep the timeline in their working state as app.history - a list of entries
 * { at, who, icon, title, text, round, phase }. Salesforce is the system of record: each save hands the list to sync(),
 * which stores the entries it has not seen (entries read from Salesforce carry sfId), and read() gives the list back.
 * An entry's Entry_Key__c (request id + hash of its content) makes a repeated save harmless - it is never stored twice.
 *
 * Append-only: entries are never updated or deleted from the portal. Written in system mode because neither the
 * applicant nor the agent has (or needs) create access - only this service writes the timeline.
 */
public inherited sharing class OnbHistoryService {
    public static final String SOURCE_PORTAL = 'Portal';
    public static final String SOURCE_BACK_OFFICE = 'Back office';

    /** Stores the entries of app.history that Salesforce does not have yet. */
    public static void sync(Id requestId, Map<String, Object> app, String source) {
        if (requestId == null || app == null || !(app.get('history') instanceof List<Object>)) {
            return;
        }
        Map<String, Application_History__c> byKey = new Map<String, Application_History__c>();
        for (Object o : (List<Object>) app.get('history')) {
            if (!(o instanceof Map<String, Object>)) {
                continue;
            }
            Map<String, Object> e = (Map<String, Object>) o;
            if (e.get('sfId') != null) {
                continue; // read from Salesforce: already stored
            }
            Application_History__c row = row(requestId, e, source);
            byKey.put(row.Entry_Key__c, row);
        }
        if (byKey.isEmpty()) {
            return;
        }
        // keys already stored are skipped: a resent entry is not a new event
        for (Application_History__c h : [SELECT Entry_Key__c FROM Application_History__c WHERE Entry_Key__c IN :byKey.keySet()]) {
            byKey.remove(h.Entry_Key__c);
        }
        if (!byKey.isEmpty()) {
            Database.insert(byKey.values(), AccessLevel.SYSTEM_MODE);
        }
    }

    /** The timeline as the portal shows it, oldest first. Each entry carries its record id as sfId. */
    public static Map<Id, List<Object>> read(Set<Id> requestIds) {
        Map<Id, List<Object>> out = new Map<Id, List<Object>>();
        for (Application_History__c h : [
            SELECT Id, Service_Request__c, Entry_Date__c, Who__c, Icon__c, Title__c, Text__c, Round_No__c, Phase__c, Details_Json__c
            FROM Application_History__c
            WHERE Service_Request__c IN :requestIds
            ORDER BY Entry_Date__c ASC, Logged_At__c ASC, Name ASC
        ]) {
            if (!out.containsKey(h.Service_Request__c)) {
                out.put(h.Service_Request__c, new List<Object>());
            }
            out.get(h.Service_Request__c).add(entry(h));
        }
        return out;
    }

    /* ------------------------------------------------------------------ mapping */

    private static Application_History__c row(Id requestId, Map<String, Object> e, String source) {
        Map<String, Object> clean = new Map<String, Object>(e);
        clean.remove('sfId');
        String at = OnbRules.text(e.get('at'));
        String round = e.get('round') == null ? '' : String.valueOf(e.get('round'));
        String fingerprint = String.join(
            new List<String>{ at, OnbRules.text(e.get('who')), OnbRules.text(e.get('title')), OnbRules.text(e.get('text')), round, OnbRules.text(e.get('phase')) },
            '|'
        );
        return new Application_History__c(
            Service_Request__c = requestId,
            Entry_Key__c = requestId + ':' + EncodingUtil.convertToHex(Crypto.generateDigest('MD5', Blob.valueOf(fingerprint))),
            Entry_Date__c = dateOf(at),
            Logged_At__c = Datetime.now(),
            Who__c = left(e.get('who'), 80),
            Source__c = source,
            Icon__c = left(e.get('icon'), 40),
            Title__c = left(e.get('title'), 255),
            Text__c = left(e.get('text'), 32768),
            Round_No__c = String.isBlank(round) ? null : Decimal.valueOf(round),
            Phase__c = left(e.get('phase'), 40),
            Details_Json__c = JSON.serialize(clean).left(32768)
        );
    }

    private static Map<String, Object> entry(Application_History__c h) {
        Map<String, Object> e = new Map<String, Object>();
        if (String.isNotBlank(h.Details_Json__c)) {
            try {
                Object parsed = JSON.deserializeUntyped(h.Details_Json__c);
                if (parsed instanceof Map<String, Object>) {
                    e.putAll((Map<String, Object>) parsed);
                }
            } catch (Exception x) {
                // the stored fields below still give the entry
            }
        }
        e.put('sfId', h.Id);
        e.put('at', h.Entry_Date__c == null ? e.get('at') : String.valueOf(h.Entry_Date__c));
        e.put('who', h.Who__c);
        e.put('icon', h.Icon__c);
        e.put('title', h.Title__c);
        e.put('text', h.Text__c);
        if (h.Round_No__c != null) {
            e.put('round', h.Round_No__c.intValue());
        }
        if (String.isNotBlank(h.Phase__c)) {
            e.put('phase', h.Phase__c);
        }
        return e;
    }

    private static Date dateOf(String iso) {
        try {
            return String.isBlank(iso) ? Date.today() : Date.valueOf(iso.left(10));
        } catch (Exception e) {
            return Date.today();
        }
    }

    private static String left(Object v, Integer n) {
        return v == null ? null : String.valueOf(v).left(n);
    }
}

/**
 * Correction rounds of a service request: what the Authority asked to correct (Review_Round__c / Review_Item__c)
 * and what the applicant changed when resubmitting.
 *
 * Relational fields carry what is reported and filtered on (round status, stage, team, due date; item step, scope,
 * outcome). Two JSON fields carry the variable-shape detail, exactly as the portal uses it:
 *   Review_Item__c.Item_Json__c     what to correct: { id, step, title, comment, scope, fields[], docs[], record }
 *   Review_Item__c.Changes_Json__c  what the applicant changed: [{ kind: diff | file, field | doc, who, label, from, to }]
 *
 * Salesforce is the system of record: the portal's app.correction (the open round) and app.corrections (the log of
 * rounds) are rebuilt from these records (portalState) and are not kept in the portal's stored state.
 */
public inherited sharing class OnbCorrectionService {
    private static final Set<String> SCOPES = new Set<String>{ 'step', 'fields', 'docs', 'record' };
    private static final Set<String> RETURNED = new Set<String>{ 'Returned for correction', 'Documents requested' };

    /* ------------------------------------------------------------------ the Authority returns items */

    /**
     * Opens a new round with an item per returned item; a round still open is closed (the new one replaces it, as in
     * the portal). corr: { stage, dueBy, officer, summary, items: [{ id, step, title, comment, scope, fields, docs, record }] }
     */
    public static Review_Round__c openRound(Id requestId, Integer stage, Map<String, Object> corr) {
        List<Object> raw = corr.get('items') instanceof List<Object> ? (List<Object>) corr.get('items') : new List<Object>();
        if (raw.isEmpty()) {
            throw new OnbException('Choose at least one item to return.');
        }
        for (Object o : raw) { // check everything before anything is written
            String c = o instanceof Map<String, Object> ? OnbRules.text(((Map<String, Object>) o).get('comment')) : null;
            if (String.isBlank(c) || c.trim().length() < 5) {
                throw new OnbException('Every returned item needs a comment for the applicant.');
            }
        }
        closeOpen(requestId, 'closed');
        String type = stage == 2 ? 'documents' : 'correction';
        Integer sameType = 0;
        Integer all = 0;
        for (Review_Round__c rr : [SELECT Round_Type__c FROM Review_Round__c WHERE Service_Request__c = :requestId AND Status__c != 'closed']) {
            all++;
            if (rr.Round_Type__c == type) {
                sameType++;
            }
        }
        Review_Round__c round = new Review_Round__c(
            Service_Request__c = requestId,
            Round_No__c = all + 1,
            Stage__c = stage,
            Round_Type__c = type,
            Label__c = (type == 'documents' ? 'Document correction ' : 'Correction ') + (sameType + 1),
            Status__c = 'open',
            Team__c = OnbRules.text(corr.get('officer')),
            Returned_On__c = Date.today(),
            Due_Date__c = dateOf(corr.get('dueBy')),
            Summary__c = OnbRules.text(corr.get('summary'))
        );
        Database.insert(round, AccessLevel.USER_MODE);

        List<Review_Item__c> items = new List<Review_Item__c>();
        Integer i = 0;
        for (Object o : raw) {
            i++;
            Map<String, Object> it = (Map<String, Object>) o;
            String comment = OnbRules.text(it.get('comment'));
            if (String.isBlank(comment) || comment.trim().length() < 5) {
                throw new OnbException('Every returned item needs a comment for the applicant.');
            }
            String key = String.isBlank(OnbRules.text(it.get('id'))) ? 'c' + i : OnbRules.text(it.get('id'));
            Map<String, Object> request = new Map<String, Object>{
                'id' => key,
                'step' => OnbRules.text(it.get('step')),
                'title' => it.get('title'),
                'comment' => comment.trim(),
                'scope' => it.get('scope') == null ? '' : it.get('scope'),
                'fields' => strings(it.get('fields')),
                'docs' => strings(it.get('docs')),
                'record' => it.get('record') instanceof Map<String, Object> ? it.get('record') : null
            };
            List<String> targets = new List<String>();
            String scope;
            if (request.get('record') != null) {
                scope = 'record';
                targets.add(OnbRules.text(((Map<String, Object>) request.get('record')).get('id')));
                targets.addAll(strings(it.get('fields')));
                targets.addAll(strings(it.get('docs')));
            } else if (!strings(it.get('fields')).isEmpty()) {
                scope = 'fields';
                targets.addAll(strings(it.get('fields')));
            } else if (!strings(it.get('docs')).isEmpty()) {
                scope = 'docs';
                targets.addAll(strings(it.get('docs')));
            } else {
                scope = 'step';
            }
            items.add(
                new Review_Item__c(
                    Review_Round__c = round.Id,
                    Item_Key__c = key.left(40),
                    Step_Key__c = OnbRules.text(it.get('step')),
                    Scope__c = SCOPES.contains(scope) ? scope : 'step',
                    Targets__c = String.join(targets, ',').left(255),
                    Title__c = String.valueOf(it.get('title') == null ? '' : it.get('title')).left(255),
                    Comment__c = comment.trim(),
                    Outcome__c = 'open',
                    Item_Json__c = JSON.serialize(request)
                )
            );
        }
        Database.insert(items, AccessLevel.USER_MODE);
        return round;
    }

    /** Open rounds of a request get the given status (closed: replaced or finished by an approval). */
    public static void closeOpen(Id requestId, String status) {
        List<Review_Round__c> open = [SELECT Id FROM Review_Round__c WHERE Service_Request__c = :requestId AND Status__c = 'open'];
        for (Review_Round__c rr : open) {
            rr.Status__c = status;
        }
        if (!open.isEmpty()) {
            Database.update(open, AccessLevel.SYSTEM_MODE);
        }
    }

    /* ------------------------------------------------------------------ the applicant resubmits */

    /**
     * The open round is marked resubmitted and each item gets what the applicant did, from the portal's correction
     * log (app.corrections, the latest resubmitted round): outcome changed | note | unchanged, the note, and the changes.
     * Items are matched by their key (c1, c2, ...). Written in system mode: the applicant has no access to review records.
     */
    public static void resubmit(Id requestId, Map<String, Object> app) {
        List<Review_Round__c> open = [
            SELECT Id, (SELECT Id, Item_Key__c FROM Review_Items__r ORDER BY Name)
            FROM Review_Round__c
            WHERE Service_Request__c = :requestId AND Status__c = 'open'
            ORDER BY Returned_On__c DESC
        ];
        if (open.isEmpty()) {
            return;
        }
        List<Object> done = latestResubmitted(app);
        Map<String, Map<String, Object>> byKey = new Map<String, Map<String, Object>>();
        for (Integer i = 0; i < done.size(); i++) {
            if (done[i] instanceof Map<String, Object>) {
                Map<String, Object> it = (Map<String, Object>) done[i];
                byKey.put(String.isBlank(OnbRules.text(it.get('id'))) ? 'c' + (i + 1) : OnbRules.text(it.get('id')), it);
            }
        }
        List<Review_Round__c> rounds = new List<Review_Round__c>();
        List<Review_Item__c> rows = new List<Review_Item__c>();
        for (Review_Round__c rr : open) {
            rounds.add(new Review_Round__c(Id = rr.Id, Status__c = 'resubmitted', Resubmitted_On__c = Date.today()));
            for (Integer i = 0; i < rr.Review_Items__r.size(); i++) {
                Review_Item__c ri = rr.Review_Items__r[i];
                Map<String, Object> it = byKey.get(String.isBlank(ri.Item_Key__c) ? 'c' + (i + 1) : ri.Item_Key__c);
                if (it == null) {
                    it = new Map<String, Object>();
                }
                List<Object> changes = it.get('changes') instanceof List<Object> ? (List<Object>) it.get('changes') : new List<Object>();
                String changesJson = JSON.serialize(changes);
                rows.add(
                    new Review_Item__c(
                        Id = ri.Id,
                        Outcome__c = it.get('outcome') == 'changed' ? 'changed' : 'unchanged',
                        Applicant_Note__c = OnbRules.text(it.get('note')),
                        Changes_Json__c = changesJson.length() > 131072 ? '[]' : changesJson
                    )
                );
            }
        }
        Database.update(rounds, AccessLevel.SYSTEM_MODE);
        Database.update(rows, AccessLevel.SYSTEM_MODE);
    }

    private static List<Object> latestResubmitted(Map<String, Object> app) {
        if (app != null && app.get('corrections') instanceof List<Object>) {
            List<Object> log = (List<Object>) app.get('corrections');
            for (Integer i = log.size() - 1; i >= 0; i--) {
                Map<String, Object> round = log[i] instanceof Map<String, Object> ? (Map<String, Object>) log[i] : new Map<String, Object>();
                if (round.get('status') == 'resubmitted' && round.get('items') instanceof List<Object>) {
                    return (List<Object>) round.get('items');
                }
            }
        }
        return new List<Object>();
    }

    /* ------------------------------------------------------------------ read back for the portal */

    /** Requests that have review rounds: their correction data comes from the records. */
    public class PortalCorrections {
        public Map<String, Object> correction; // the open round, while the request is with the applicant; else null
        public List<Object> corrections = new List<Object>(); // every round, oldest first (replaced rounds left out)
    }

    /** The portal's app.correction and app.corrections, built from the review records. Absent for requests without rounds. */
    public static Map<Id, PortalCorrections> portalState(Map<Id, String> statusById) {
        Map<Id, PortalCorrections> out = new Map<Id, PortalCorrections>();
        for (Review_Round__c rr : [
            SELECT
                Id, Service_Request__c, Round_No__c, Stage__c, Round_Type__c, Label__c, Status__c, Team__c, Returned_On__c, Due_Date__c,
                Resubmitted_On__c, Summary__c,
                (SELECT Item_Key__c, Step_Key__c, Scope__c, Targets__c, Title__c, Comment__c, Outcome__c, Applicant_Note__c, Item_Json__c, Changes_Json__c FROM Review_Items__r ORDER BY Name)
            FROM Review_Round__c
            WHERE Service_Request__c IN :statusById.keySet() AND Status__c != 'closed'
            ORDER BY Round_No__c ASC NULLS FIRST, Returned_On__c ASC, Name ASC
        ]) {
            if (!out.containsKey(rr.Service_Request__c)) {
                out.put(rr.Service_Request__c, new PortalCorrections());
            }
            PortalCorrections pc = out.get(rr.Service_Request__c);
            Integer no = pc.corrections.size() + 1;
            List<Object> items = new List<Object>();
            List<Object> requested = new List<Object>();
            for (Review_Item__c ri : rr.Review_Items__r) {
                Map<String, Object> req = request(ri);
                requested.add(new Map<String, Object>(req));
                if (rr.Status__c == 'resubmitted') {
                    req.put('outcome', ri.Outcome__c == 'changed' ? 'changed' : String.isNotBlank(ri.Applicant_Note__c) ? 'note' : 'unchanged');
                    req.put('note', ri.Applicant_Note__c == null ? '' : ri.Applicant_Note__c);
                    req.put('changes', readList(ri.Changes_Json__c));
                }
                items.add(req);
            }
            Map<String, Object> round = new Map<String, Object>{
                'no' => rr.Round_No__c == null ? no : rr.Round_No__c.intValue(),
                'sfId' => rr.Id,
                'type' => rr.Round_Type__c,
                'stage' => rr.Stage__c == 2 ? 2 : 1,
                'label' => String.isBlank(rr.Label__c) ? (rr.Round_Type__c == 'documents' ? 'Document correction ' : 'Correction ') + no : rr.Label__c,
                'status' => rr.Status__c,
                'returnedOn' => iso(rr.Returned_On__c),
                'dueBy' => iso(rr.Due_Date__c),
                'officer' => rr.Team__c,
                'summary' => rr.Summary__c == null ? '' : rr.Summary__c,
                'items' => items
            };
            if (rr.Resubmitted_On__c != null) {
                round.put('resubmittedOn', iso(rr.Resubmitted_On__c));
            }
            pc.corrections.add(round);
            if (rr.Status__c == 'open' && RETURNED.contains(statusById.get(rr.Service_Request__c))) {
                pc.correction = new Map<String, Object>{
                    'stage' => round.get('stage'),
                    'returnedOn' => round.get('returnedOn'),
                    'dueBy' => round.get('dueBy'),
                    'officer' => round.get('officer'),
                    'summary' => round.get('summary'),
                    'items' => requested
                };
            }
        }
        return out;
    }

    /** What to correct, as the portal opens it - from Item_Json__c, or from the fields for older items. */
    private static Map<String, Object> request(Review_Item__c ri) {
        Map<String, Object> req = new Map<String, Object>();
        if (String.isNotBlank(ri.Item_Json__c)) {
            try {
                Object parsed = JSON.deserializeUntyped(ri.Item_Json__c);
                if (parsed instanceof Map<String, Object>) {
                    req.putAll((Map<String, Object>) parsed);
                }
            } catch (Exception e) {
                req.clear();
            }
        }
        if (req.isEmpty()) {
            List<String> targets = String.isBlank(ri.Targets__c) ? new List<String>() : ri.Targets__c.split(',');
            req.put('id', ri.Item_Key__c);
            req.put('step', ri.Step_Key__c);
            req.put('title', ri.Title__c);
            req.put('comment', ri.Comment__c);
            req.put('scope', ri.Scope__c == 'step' ? 'step' : '');
            req.put('fields', ri.Scope__c == 'fields' ? targets : new List<String>());
            req.put('docs', ri.Scope__c == 'docs' ? targets : new List<String>());
            req.put('record', null);
        }
        return req;
    }

    /* ------------------------------------------------------------------ helpers */

    private static List<Object> readList(String raw) {
        try {
            Object parsed = String.isBlank(raw) ? null : JSON.deserializeUntyped(raw);
            return parsed instanceof List<Object> ? (List<Object>) parsed : new List<Object>();
        } catch (Exception e) {
            return new List<Object>();
        }
    }

    private static List<String> strings(Object o) {
        List<String> out = new List<String>();
        if (o instanceof List<Object>) {
            for (Object x : (List<Object>) o) {
                if (x != null && String.isNotBlank(String.valueOf(x))) {
                    out.add(String.valueOf(x));
                }
            }
        }
        return out;
    }

    private static String iso(Date d) {
        return d == null ? null : String.valueOf(d);
    }

    private static Date dateOf(Object o) {
        try {
            return o == null ? null : Date.valueOf(String.valueOf(o));
        } catch (Exception e) {
            return null;
        }
    }
}

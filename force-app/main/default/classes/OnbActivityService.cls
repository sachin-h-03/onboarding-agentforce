/**
 * Business activities of a draft application: add, remove and choose the main activity.
 *
 * Names are matched against the active Business_Activity__c catalogue (exact name first, then a single partial
 * match). The result is written to both places the platform reads:
 *  - Application_Data__c "activities" (list of names) and "mainActivity", which the portal form shows;
 *  - Licensed_Activity__c child records, which readiness and the officers' review use.
 * The form's rule is kept: the first activity added becomes the main one, and removing the main activity makes the
 * first remaining one main.
 */
public with sharing class OnbActivityService {
    public static final String ACTION = 'SetBusinessActivities';

    public class ActivityInput {
        public Id contactId;
        public Id applicationId;
        public List<String> add = new List<String>();
        public List<String> remove = new List<String>();
        public String mainActivity;
        /** True when add is the complete new list: every activity not in it is removed. */
        public Boolean replaceAll = false;
        public Boolean confirmed = false;
        public String sessionId;
    }

    public class ActivityResult {
        public Boolean success = false;
        public String message;
        public List<String> activities = new List<String>();
        public String mainActivity;
        public List<String> notRecognised = new List<String>();
        public Integer extraActivityFee = 0;
        public OnbReadinessService.Result readiness;
    }

    /** Active catalogue, in name order. */
    public static List<Business_Activity__c> catalogue() {
        if (OnbAccess.actsAsPortalUser()) { // the public activity catalogue; a portal applicant has no object access to it
            return [SELECT Id, Name, Category__c FROM Business_Activity__c WHERE Active__c = TRUE WITH SYSTEM_MODE ORDER BY Name];
        }
        return [SELECT Id, Name, Category__c FROM Business_Activity__c WHERE Active__c = TRUE WITH USER_MODE ORDER BY Name];
    }

    /** Catalogue entry for a name the applicant gave, or null when none or more than one matches. */
    @TestVisible
    private static Business_Activity__c match(String raw, List<Business_Activity__c> cat) {
        String s = raw == null ? '' : raw.trim().toLowerCase();
        if (s == '') {
            return null;
        }
        List<Business_Activity__c> partial = new List<Business_Activity__c>();
        for (Business_Activity__c b : cat) {
            String n = b.Name.toLowerCase();
            if (n == s) {
                return b;
            }
            if (n.contains(s) || s.contains(n)) {
                partial.add(b);
            }
        }
        return partial.size() == 1 ? partial[0] : null;
    }

    public static List<ActivityResult> setActivities(List<ActivityInput> inputs) {
        Set<Id> contactIds = new Set<Id>();
        Set<Id> requestIds = new Set<Id>();
        for (ActivityInput i : inputs) {
            contactIds.add(i.contactId);
            requestIds.add(i.applicationId);
        }
        Set<String> allowed = OnbAccess.accessiblePairs(contactIds, requestIds);
        Set<Id> okIds = new Set<Id>();
        for (ActivityInput i : inputs) {
            if (allowed.contains(OnbAccess.key(i.contactId, i.applicationId))) {
                okIds.add(i.applicationId);
            }
        }
        Map<Id, Service_Request__c> recs = new Map<Id, Service_Request__c>(OnbApplicationSelector.byIds(okIds));
        List<Business_Activity__c> cat = catalogue();
        Map<String, Business_Activity__c> byName = new Map<String, Business_Activity__c>();
        for (Business_Activity__c b : cat) {
            byName.put(b.Name, b);
        }
        Map<Id, List<Licensed_Activity__c>> existing = new Map<Id, List<Licensed_Activity__c>>();
        for (Licensed_Activity__c la : OnbApplicationSelector.licensedActivities(recs.keySet())) {
            if (!existing.containsKey(la.Service_Request__c)) {
                existing.put(la.Service_Request__c, new List<Licensed_Activity__c>());
            }
            existing.get(la.Service_Request__c).add(la);
        }
        Integer included = 5;
        Decimal extraFee = 1000;
        Onb_Fee__mdt fee = Onb_Fee__mdt.getInstance('Extra_Activity');
        if (fee != null) {
            extraFee = fee.Amount__c == null ? extraFee : fee.Amount__c;
            included = fee.Included_Count__c == null ? included : Integer.valueOf(fee.Included_Count__c);
        }

        List<ActivityResult> results = new List<ActivityResult>();
        List<Service_Request__c> toSave = new List<Service_Request__c>();
        List<Licensed_Activity__c> toInsert = new List<Licensed_Activity__c>();
        List<Licensed_Activity__c> toUpdate = new List<Licensed_Activity__c>();
        List<Licensed_Activity__c> toDelete = new List<Licensed_Activity__c>();
        List<Agent_Action_Audit__c> audits = new List<Agent_Action_Audit__c>();
        Map<Id, String> events = new Map<Id, String>();

        for (ActivityInput inp : inputs) {
            ActivityResult res = new ActivityResult();
            results.add(res);
            Service_Request__c r = recs.get(inp.applicationId);
            if (r == null || !allowed.contains(OnbAccess.key(inp.contactId, inp.applicationId))) {
                res.message = OnbAccess.NOT_FOUND;
                continue;
            }
            if (inp.confirmed != true) {
                res.message = 'The applicant has not confirmed these activities.';
                audits.add(OnbAuditService.entry(ACTION, r.Id, inp.contactId, inp.sessionId, 'Rejected', res.message));
                continue;
            }
            if (r.Status__c != 'Draft') {
                res.message = 'The application is with the Authority (status: ' + r.Status__c + '), so its activities cannot be changed now.';
                audits.add(OnbAuditService.entry(ACTION, r.Id, inp.contactId, inp.sessionId, 'Rejected', res.message));
                continue;
            }

            Map<String, Object> data = OnbData.read(r.Application_Data__c);
            List<String> current = new List<String>();
            if (data.get('activities') instanceof List<Object>) {
                for (Object o : (List<Object>) data.get('activities')) {
                    if (o != null && byName.containsKey(String.valueOf(o))) {
                        current.add(String.valueOf(o));
                    }
                }
            }
            String main = OnbRules.text(data.get('mainActivity'));
            List<String> beforeList = current.clone();
            String beforeMain = main;
            if (inp.replaceAll == true) {
                current.clear();
            }

            for (String raw : inp.remove) {
                Business_Activity__c b = match(raw, cat);
                if (b == null) {
                    res.notRecognised.add(raw);
                } else if (current.contains(b.Name)) {
                    current.remove(current.indexOf(b.Name));
                }
            }
            for (String raw : inp.add) {
                Business_Activity__c b = match(raw, cat);
                if (b == null) {
                    res.notRecognised.add(raw);
                } else if (!current.contains(b.Name)) {
                    current.add(b.Name);
                }
            }
            if (String.isNotBlank(inp.mainActivity)) {
                Business_Activity__c b = match(inp.mainActivity, cat);
                if (b == null) {
                    res.notRecognised.add(inp.mainActivity);
                } else {
                    if (!current.contains(b.Name)) {
                        current.add(b.Name);
                    }
                    main = b.Name;
                }
            }
            if (inp.replaceAll == true && !res.notRecognised.isEmpty()) {
                // a partly matched complete list would silently drop activities: save nothing and ask
                res.activities = beforeList;
                res.mainActivity = beforeMain;
                res.message = 'Activities not changed. Not in the activity list: ' + String.join(res.notRecognised, ', ') + '.';
                continue;
            }
            if (main == null || !current.contains(main)) {
                main = current.isEmpty() ? null : current[0];
            }

            res.activities = current;
            res.mainActivity = main;
            res.extraActivityFee = Integer.valueOf(Math.max(0, current.size() - included) * extraFee);
            Boolean changed = current != beforeList || main != beforeMain;
            if (!changed) {
                res.success = res.notRecognised.isEmpty();
                res.message = res.notRecognised.isEmpty()
                    ? 'No change: these activities were already saved.'
                    : 'Nothing was saved. Not in the activity list: ' + String.join(res.notRecognised, ', ') + '.';
                continue;
            }

            data.put('activities', current);
            data.put('mainActivity', main);
            r.Application_Data__c = JSON.serialize(data);
            toSave.add(new Service_Request__c(Id = r.Id, Application_Data__c = r.Application_Data__c));

            Map<Id, Licensed_Activity__c> have = new Map<Id, Licensed_Activity__c>();
            for (Licensed_Activity__c la : existing.containsKey(r.Id) ? existing.get(r.Id) : new List<Licensed_Activity__c>()) {
                if (have.containsKey(la.Business_Activity__c)) {
                    toDelete.add(la); // duplicate row
                } else {
                    have.put(la.Business_Activity__c, la);
                }
            }
            Set<Id> wanted = new Set<Id>();
            for (String n : current) {
                Business_Activity__c b = byName.get(n);
                wanted.add(b.Id);
                Boolean isMain = n == main;
                Licensed_Activity__c la = have.get(b.Id);
                if (la == null) {
                    toInsert.add(new Licensed_Activity__c(Service_Request__c = r.Id, Business_Activity__c = b.Id, Main__c = isMain));
                } else if (la.Main__c != isMain) {
                    toUpdate.add(new Licensed_Activity__c(Id = la.Id, Main__c = isMain));
                }
            }
            for (Id baId : have.keySet()) {
                if (!wanted.contains(baId)) {
                    toDelete.add(have.get(baId));
                }
            }

            res.success = true;
            res.message =
                'Saved ' + current.size() + ' activit' + (current.size() == 1 ? 'y' : 'ies') +
                (main == null ? '.' : '; main activity: ' + main + '.') +
                (res.notRecognised.isEmpty() ? '' : ' Not in the activity list: ' + String.join(res.notRecognised, ', ') + '.');
            audits.add(
                OnbAuditService.withChange(
                    OnbAuditService.entry(ACTION, r.Id, inp.contactId, inp.sessionId, 'Success', res.message.left(255)),
                    new Map<String, Object>{ 'activities' => beforeList, 'mainActivity' => beforeMain },
                    new Map<String, Object>{ 'activities' => current, 'mainActivity' => main }
                )
            );
            events.put(r.Id, OnbEvents.FIELDS_UPDATED);
        }

        OnbDml.deleteChecked(toDelete);
        OnbDml.updateChecked(toUpdate);
        OnbDml.insertChecked(toInsert);
        OnbDml.updateChecked(toSave);
        OnbEvents.publish(events);
        OnbAuditService.save(audits);

        if (!events.isEmpty()) {
            recs = new Map<Id, Service_Request__c>(OnbApplicationSelector.byIds(events.keySet()));
        }
        Map<Id, OnbReadinessService.Result> readiness = OnbReadinessService.evaluate(recs.values());
        for (Integer i = 0; i < inputs.size(); i++) {
            if (recs.containsKey(inputs[i].applicationId) && results[i].message != OnbAccess.NOT_FOUND) {
                results[i].readiness = readiness.get(inputs[i].applicationId);
            }
        }
        return results;
    }
}

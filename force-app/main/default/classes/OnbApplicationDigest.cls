/**
 * A compact, model-friendly view of one application for the officer copilot (I1 summary, I2 AI review).
 *
 * Data minimisation: contact details and identity numbers (email, mobile, passport, Emirates ID, bank details) are left
 * out - the model does not need them to summarise or to spot inconsistencies; rule checks that need them
 * (OnbConsistencyRules) run in Apex on the full data.
 */
public with sharing class OnbApplicationDigest {
    private static final Pattern PRIVATE_KEY = Pattern.compile('(?i).*(email|mobile|phone|dial|passport|emirates|iban|account|swift|password|token).*');

    public class Owner {
        public String id;
        public String name;
        public String kind; // individual | corporate | company (the applicant company itself)
        public String role;
        public String parentId;
        public String parentName;
        public Decimal shareOfParent; // % of the parent it owns
        public Decimal effective; // % of the applicant company it owns through the chain
        public Map<String, Object> d = new Map<String, Object>();
    }

    /** Ownership rows with the effective share of the applicant company (product of the shares up the chain). */
    public static List<Owner> owners(Map<String, Object> data) {
        Map<String, Owner> byId = new Map<String, Owner>();
        List<Owner> out = new List<Owner>();
        for (Object o : OnbAi.items(OnbAi.obj(data.get('ownership')).get('rows'))) {
            Map<String, Object> r = OnbAi.obj(o);
            Owner w = new Owner();
            w.id = OnbAi.text(r.get('id'));
            w.name = OnbAi.text(r.get('name'));
            w.kind = OnbAi.text(r.get('kind'));
            w.role = OnbAi.text(r.get('role'));
            w.parentId = OnbAi.text(r.get('parentId'));
            w.shareOfParent = num(r.get('share'));
            w.d = OnbAi.obj(r.get('d'));
            if (String.isBlank(w.name) && w.kind == 'individual') {
                w.name = (String.valueOf(w.d.get('firstName') == null ? '' : w.d.get('firstName')) + ' ' + String.valueOf(w.d.get('lastName') == null ? '' : w.d.get('lastName'))).trim();
            }
            if (w.id != null) {
                byId.put(w.id, w);
            }
            out.add(w);
        }
        for (Owner w : out) {
            w.effective = effective(w, byId, 0);
            Owner p = w.parentId == null ? null : byId.get(w.parentId);
            w.parentName = p == null ? null : p.name;
        }
        return out;
    }

    private static Decimal effective(Owner w, Map<String, Owner> byId, Integer depth) {
        if (w.parentId == null || depth > 12) {
            return 100; // the applicant company itself
        }
        Owner p = byId.get(w.parentId);
        if (p == null) {
            return 0;
        }
        return (effective(p, byId, depth + 1) * (w.shareOfParent == null ? 0 : w.shareOfParent) / 100).setScale(2);
    }

    public static List<Map<String, Object>> officers(Map<String, Object> data) {
        List<Map<String, Object>> out = new List<Map<String, Object>>();
        for (Object o : OnbAi.items(data.get('officers'))) {
            out.add(OnbAi.obj(o));
        }
        return out;
    }

    /** The digest the prompt templates read. */
    public static Map<String, Object> build(Service_Request__c r, Map<String, Object> data, List<Application_Document__c> docs, List<Review_Round__c> rounds, List<Application_History__c> history) {
        Map<String, Object> app = new Map<String, Object>{
            'reference' => r.Name,
            'status' => r.Status__c,
            'stage' => r.Stage__c,
            'submittedOn' => r.Submitted_On__c,
            'nameApprovalStatus' => r.Name_Approval_Status__c
        };
        Map<String, Object> answers = new Map<String, Object>();
        for (String k : data.keySet()) {
            Object v = data.get(k);
            if (PRIVATE_KEY.matcher(k).matches() || k == 'ownership' || k == 'officers' || k == 'uploads' || k == 'nameCheck' || k == 'arManual') {
                continue;
            }
            if (v instanceof String || v instanceof Boolean || v instanceof Decimal || v instanceof Integer || v instanceof Long || v instanceof Double) {
                answers.put(k, v);
            } else if (v instanceof List<Object> && isFlat((List<Object>) v)) {
                answers.put(k, v);
            }
        }
        app.put('answers', answers);

        List<Map<String, Object>> own = new List<Map<String, Object>>();
        for (Owner w : owners(data)) {
            Map<String, Object> m = new Map<String, Object>{
                'name' => w.name, 'kind' => w.kind, 'role' => w.role, 'ownedBy' => w.parentName,
                'percentOfParent' => w.shareOfParent, 'effectivePercentOfCompany' => w.parentId == null ? null : w.effective
            };
            for (String k : new List<String>{ 'nationality', 'residency', 'pep', 'regCountry', 'listed', 'govOwned', 'passportExpiry' }) {
                if (w.d.get(k) != null) {
                    m.put(k, w.d.get(k));
                }
            }
            own.add(m);
        }
        app.put('ownership', own);
        // computed here, not by the model: natural persons with 25% or more effective ownership
        List<Map<String, Object>> ubos = new List<Map<String, Object>>();
        for (Owner w : owners(data)) {
            if (w.kind == 'individual' && w.effective != null && w.effective >= OnbConsistencyRules.UBO_THRESHOLD) {
                ubos.add(new Map<String, Object>{ 'name' => w.name, 'effectivePercentOfCompany' => w.effective });
            }
        }
        app.put('beneficialOwners', ubos);

        List<Map<String, Object>> offs = new List<Map<String, Object>>();
        for (Map<String, Object> o : officers(data)) {
            offs.add(new Map<String, Object>{ 'name' => o.get('name'), 'roles' => o.get('roles'), 'nationality' => o.get('nationality') });
        }
        app.put('officers', offs);

        Map<String, Object> uploads = OnbAi.obj(data.get('uploads'));
        Map<String, Object> files = new Map<String, Object>();
        for (String k : uploads.keySet()) {
            files.put(k, OnbAi.items(uploads.get(k)).size());
        }
        app.put('uploadedFilesByRequirement', files);

        List<Map<String, Object>> read = new List<Map<String, Object>>();
        for (Application_Document__c d : docs) {
            Map<String, Object> res = OnbAi.obj(OnbDocumentReader.parseQuietly(d.Extracted_Json__c));
            Map<String, Object> values = new Map<String, Object>();
            Map<String, Object> fields = OnbAi.obj(res.get('fields'));
            for (String k : fields.keySet()) {
                if (!PRIVATE_KEY.matcher(k).matches() && !k.containsIgnoreCase('number')) {
                    values.put(k, OnbDocumentReader.value(fields, k));
                }
            }
            List<String> checks = new List<String>();
            for (Object c : OnbAi.items(res.get('checks'))) {
                checks.add(OnbAi.text(OnbAi.obj(c).get('text')));
            }
            read.add(new Map<String, Object>{ 'document' => res.get('label'), 'status' => d.Status__c, 'values' => values, 'checks' => checks });
        }
        app.put('documentsReadByAi', read);

        List<Map<String, Object>> rs = new List<Map<String, Object>>();
        for (Review_Round__c rr : rounds) {
            List<Map<String, Object>> items = new List<Map<String, Object>>();
            for (Review_Item__c it : rr.Review_Items__r) {
                items.add(new Map<String, Object>{
                    'title' => it.Title__c, 'officerComment' => it.Comment__c, 'outcome' => it.Outcome__c,
                    'applicantNote' => it.Applicant_Note__c, 'applicantChanged' => String.isNotBlank(it.Changes_Json__c)
                });
            }
            rs.add(new Map<String, Object>{
                'label' => rr.Label__c, 'status' => rr.Status__c, 'returnedOn' => rr.Returned_On__c,
                'dueDate' => rr.Due_Date__c, 'resubmittedOn' => rr.Resubmitted_On__c, 'items' => items
            });
        }
        app.put('reviewRounds', rs);

        List<Map<String, Object>> hist = new List<Map<String, Object>>();
        for (Application_History__c h : history) {
            hist.add(new Map<String, Object>{ 'date' => h.Entry_Date__c, 'who' => h.Who__c, 'title' => h.Title__c, 'text' => h.Text__c == null ? null : h.Text__c.left(300) });
        }
        app.put('recentHistory', hist);
        return app;
    }

    private static Boolean isFlat(List<Object> l) {
        for (Object o : l) {
            if (!(o instanceof String)) {
                return false;
            }
        }
        return true;
    }

    public static Decimal num(Object v) {
        try {
            return v == null || String.isBlank(String.valueOf(v)) ? null : Decimal.valueOf(String.valueOf(v));
        } catch (Exception e) {
            return null;
        }
    }

    public static String hash(Object digest) {
        return EncodingUtil.convertToHex(Crypto.generateDigest('SHA-256', Blob.valueOf(JSON.serialize(digest))));
    }
}

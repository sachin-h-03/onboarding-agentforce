/**
 * Rule-based consistency and risk checks for the officer (I2). Deterministic: the same application always gives the same
 * findings, and each has a stable key (Rule__c = CODE:subject) so an officer's decision survives a re-run.
 * The AI review (Onb_Consistency_Review) only adds observations these rules cannot make.
 *
 * Sources: the form answers (ownership, officers, activities, names) and the documents read by OnbDocumentReader.
 */
public with sharing class OnbConsistencyRules {
    public static final Decimal UBO_THRESHOLD = 25;

    public class Finding {
        public String key; // CODE:subject, max 80
        public String title;
        public String severity; // Critical | Warning | Info
        public String explanation;
        public Map<String, Object> evidence = new Map<String, Object>();
        public Finding(String code, String subject, String severity, String title, String explanation) {
            this.key = (code + (String.isBlank(subject) ? '' : ':' + subject)).left(80);
            this.severity = severity;
            this.title = title.left(255);
            this.explanation = explanation;
        }
    }

    public static List<Finding> evaluate(Map<String, Object> data, List<Application_Document__c> docs, Date today) {
        List<Finding> out = new List<Finding>();
        List<OnbApplicationDigest.Owner> owners = OnbApplicationDigest.owners(data);
        List<Map<String, Object>> officers = OnbApplicationDigest.officers(data);
        ownership(data, owners, out);
        passports(owners, docs, today, out);
        people(owners, officers, out);
        documents(docs, out);
        activitiesAndNames(data, officers, out);
        return out;
    }

    /* ---------------- shares and beneficial owners ---------------- */
    private static void ownership(Map<String, Object> data, List<OnbApplicationDigest.Owner> owners, List<Finding> out) {
        if (owners.isEmpty()) {
            return;
        }
        Map<String, Decimal> childTotal = new Map<String, Decimal>();
        Map<String, OnbApplicationDigest.Owner> byId = new Map<String, OnbApplicationDigest.Owner>();
        String rootId;
        for (OnbApplicationDigest.Owner w : owners) {
            byId.put(w.id, w);
            if (w.parentId == null) {
                rootId = w.id;
                continue;
            }
            Decimal t = childTotal.containsKey(w.parentId) ? childTotal.get(w.parentId) : 0;
            childTotal.put(w.parentId, t + (w.shareOfParent == null ? 0 : w.shareOfParent));
        }
        for (String parentId : childTotal.keySet()) {
            Decimal t = childTotal.get(parentId).setScale(2);
            if (Math.abs(t - 100) > 0.01) {
                OnbApplicationDigest.Owner p = byId.get(parentId);
                Boolean root = parentId == rootId;
                Finding f = new Finding(root ? 'OWN_TOTAL' : 'OWN_SUBTOTAL', root ? null : parentId, root ? 'Critical' : 'Warning',
                    root ? 'Shareholdings add up to ' + t + '%, not 100%' : 'Owners of ' + (p == null ? parentId : p.name) + ' add up to ' + t + '%',
                    root ? 'The direct shareholders of the company together hold ' + t + '% of it. The register must account for 100%.'
                        : 'The owners listed for ' + (p == null ? parentId : p.name) + ' hold ' + t + '% of it, so beneficial ownership through it cannot be worked out reliably.');
                f.evidence.put('total', t);
                out.add(f);
            }
        }
        Boolean anyUbo = false;
        for (OnbApplicationDigest.Owner w : owners) {
            if (w.kind == 'individual' && w.effective != null && w.effective >= UBO_THRESHOLD) {
                anyUbo = true;
            }
            if (w.kind == 'individual' && String.valueOf(w.d.get('pep')) == 'Yes') {
                out.add(new Finding('OWNER_PEP', w.id, 'Warning', w.name + ' is a politically exposed person',
                    w.name + ' (' + w.role + ', ' + w.effective + '% effective) is declared as a politically exposed person. Enhanced due diligence applies.'));
            }
        }
        // direct shareholders against the set-up answer (applications submitted before the portal enforced it, agent edits)
        List<String> holderProblems = OnbShareholderRule.problems(data);
        if (!holderProblems.isEmpty()) {
            out.add(new Finding('HOLDERS_MISMATCH', null, 'Warning', 'Shareholders do not match the set-up answer', String.join(holderProblems, ' ')));
        }
        if (!anyUbo && rootId != null && owners.size() > 1) {
            out.add(new Finding('UBO_NONE', null, 'Warning', 'No individual owns ' + UBO_THRESHOLD + '% or more',
                'No natural person reaches ' + UBO_THRESHOLD + '% effective ownership. Check that a senior managing official is declared as the beneficial owner.'));
        }
    }

    /* ---------------- passports: expiry, the document read, duplicates ---------------- */
    private static void passports(List<OnbApplicationDigest.Owner> owners, List<Application_Document__c> docs, Date today, List<Finding> out) {
        Map<Id, Application_Document__c> docById = new Map<Id, Application_Document__c>(docs);
        for (OnbApplicationDigest.Owner w : owners) {
            if (w.kind != 'individual') {
                continue;
            }
            Date exp = OnbAi.isoDate(w.d.get('passportExpiry'));
            if (exp != null && exp < today) {
                out.add(new Finding('PASSPORT_EXPIRED', w.id, 'Critical', 'Passport of ' + w.name + ' has expired', 'The passport given for ' + w.name + ' expired on ' + OnbAi.fmt(exp) + '.'));
            } else if (exp != null && exp < today.addMonths(6)) {
                out.add(new Finding('PASSPORT_EXPIRING', w.id, 'Warning', 'Passport of ' + w.name + ' expires within 6 months', 'The passport given for ' + w.name + ' expires on ' + OnbAi.fmt(exp) + '.'));
            }
            Id docId = OnbActionSupport.toId(OnbAi.text(w.d.get('passportDocId')));
            Application_Document__c doc = docId == null ? null : docById.get(docId);
            if (doc == null) {
                continue;
            }
            Map<String, Object> res = OnbAi.obj(OnbDocumentReader.parseQuietly(doc.Extracted_Json__c));
            Map<String, Object> fields = OnbAi.obj(res.get('fields'));
            List<String> diffs = new List<String>();
            String severity = 'Warning';
            String pNo = OnbDocumentReader.value(fields, 'passport');
            if (pNo != null && w.d.get('passport') != null && norm(pNo) != norm(String.valueOf(w.d.get('passport')))) {
                diffs.add('passport number (form ' + w.d.get('passport') + ', passport ' + pNo + ')');
                severity = 'Critical';
            }
            String sur = OnbDocumentReader.value(fields, 'lastName');
            if (sur != null && w.d.get('lastName') != null && !OnbDocumentReader.sameName(sur, String.valueOf(w.d.get('lastName')))) {
                diffs.add('surname (form ' + w.d.get('lastName') + ', passport ' + sur + ')');
            }
            String dob = OnbDocumentReader.value(fields, 'dob');
            if (dob != null && w.d.get('dob') != null && dob != String.valueOf(w.d.get('dob'))) {
                diffs.add('date of birth (form ' + w.d.get('dob') + ', passport ' + dob + ')');
            }
            String pExp = OnbDocumentReader.value(fields, 'passportExpiry');
            if (pExp != null && w.d.get('passportExpiry') != null && pExp != String.valueOf(w.d.get('passportExpiry'))) {
                diffs.add('expiry date (form ' + w.d.get('passportExpiry') + ', passport ' + pExp + ')');
            }
            if (!diffs.isEmpty()) {
                Finding f = new Finding('PASSPORT_MISMATCH', w.id, severity, 'Form differs from the passport of ' + w.name,
                    'What was typed for ' + w.name + ' differs from the uploaded passport: ' + String.join(diffs, '; ') + '.');
                f.evidence.put('documentId', doc.Id);
                f.evidence.put('contentDocumentId', res.get('contentDocumentId'));
                out.add(f);
            }
        }
    }

    /* ---------------- people: duplicates, officers vs owners, key roles ---------------- */
    private static void people(List<OnbApplicationDigest.Owner> owners, List<Map<String, Object>> officers, List<Finding> out) {
        Map<String, Set<String>> namesByPassport = new Map<String, Set<String>>();
        List<String> ownerNames = new List<String>();
        Set<String> ownerPassports = new Set<String>();
        for (OnbApplicationDigest.Owner w : owners) {
            if (w.kind != 'individual') {
                continue;
            }
            ownerNames.add(w.name);
            addPassport(namesByPassport, w.d.get('passport'), w.name);
            if (w.d.get('passport') != null) {
                ownerPassports.add(norm(String.valueOf(w.d.get('passport'))));
            }
        }
        for (Map<String, Object> o : officers) {
            addPassport(namesByPassport, o.get('passport'), OnbAi.text(o.get('name')));
        }
        for (String p : namesByPassport.keySet()) {
            List<String> names = new List<String>(namesByPassport.get(p));
            Boolean different = false;
            for (Integer i = 1; i < names.size(); i++) {
                if (!OnbDocumentReader.sameName(names[0], names[i])) {
                    different = true;
                }
            }
            if (different) {
                out.add(new Finding('DUP_PASSPORT', p.right(20), 'Critical', 'Same passport number for different people',
                    'Passport number ending ' + p.right(4) + ' is given for ' + String.join(names, ' and ') + '.'));
            }
        }
        Boolean gm = false;
        for (Map<String, Object> o : officers) {
            List<String> roles = OnbAi.texts(o.get('roles'));
            String name = OnbAi.text(o.get('name'));
            if (roles.contains('General Manager')) {
                gm = true;
            }
            if (roles.contains('Shareholder') && !owners.isEmpty()) {
                Boolean found = o.get('passport') != null && ownerPassports.contains(norm(String.valueOf(o.get('passport'))));
                for (String n : ownerNames) {
                    found = found || OnbDocumentReader.sameName(n, name);
                }
                if (!found) {
                    out.add(new Finding('OFFICER_NOT_OWNER', OnbAi.text(o.get('id')), 'Warning', name + ' is listed as a shareholder but not in the ownership register',
                        name + ' has the Shareholder role among the officers, but no individual with that name or passport is in the share register.'));
                }
            }
        }
        if (!officers.isEmpty() && !gm) {
            out.add(new Finding('GM_MISSING', null, 'Warning', 'No General Manager appointed', 'None of the officers has the General Manager role.'));
        }
    }

    /* ---------------- documents read by AI ---------------- */
    private static void documents(List<Application_Document__c> docs, List<Finding> out) {
        for (Application_Document__c d : docs) {
            Map<String, Object> res = OnbAi.obj(OnbDocumentReader.parseQuietly(d.Extracted_Json__c));
            for (Object o : OnbAi.items(res.get('checks'))) {
                Map<String, Object> c = OnbAi.obj(o);
                String sev = OnbAi.text(c.get('severity'));
                if (sev != 'critical' && sev != 'warning') {
                    continue;
                }
                Finding f = new Finding('DOC_' + OnbAi.text(c.get('code')), d.Id, sev == 'critical' ? 'Critical' : 'Warning',
                    OnbAi.text(res.get('label')) + ': ' + OnbAi.text(c.get('text')), OnbAi.text(c.get('text')) + ' (file ' + OnbAi.text(res.get('fileName')) + ', read by AI)');
                f.evidence.put('documentId', d.Id);
                f.evidence.put('contentDocumentId', res.get('contentDocumentId'));
                out.add(f);
            }
        }
    }

    /* ---------------- activities and names ---------------- */
    private static void activitiesAndNames(Map<String, Object> data, List<Map<String, Object>> officers, List<Finding> out) {
        List<String> acts = OnbAi.texts(data.get('activities'));
        String main = OnbAi.text(data.get('mainActivity'));
        if (String.isNotBlank(main) && !acts.isEmpty() && !acts.contains(main)) {
            out.add(new Finding('MAIN_ACTIVITY', null, 'Warning', 'Main activity is not among the licensed activities',
                'The main activity "' + main + '" is not in the list of business activities.'));
        }
        String n1 = OnbAi.text(data.get('name1En'));
        String n2 = OnbAi.text(data.get('name2En'));
        if (String.isNotBlank(n1) && String.isNotBlank(n2) && OnbDocumentReader.sameName(n1, n2)) {
            out.add(new Finding('NAMES_SAME', null, 'Info', 'Proposed names are almost the same',
                'Name choices "' + n1 + '" and "' + n2 + '" are nearly identical, so the second gives no real alternative.'));
        }
    }

    /* ---------------- helpers ---------------- */
    private static void addPassport(Map<String, Set<String>> m, Object passport, String name) {
        if (passport == null || String.isBlank(String.valueOf(passport)) || String.isBlank(name)) {
            return;
        }
        String p = norm(String.valueOf(passport));
        if (!m.containsKey(p)) {
            m.put(p, new Set<String>());
        }
        m.get(p).add(name);
    }

    private static String norm(String s) {
        return s == null ? '' : s.toUpperCase().replaceAll('[^A-Z0-9]', '');
    }
}

/**
 * Reads uploaded applicant documents (P4): the multimodal prompt template Onb_Read_Document returns the printed
 * values, then this class checks them by rule - expiry, age of a certificate, the name on the document against the
 * application. The model reads; it never decides whether a document is acceptable.
 *
 * Runs in OnbAiJob as the event subscriber's user (an internal user with the Prompt Template User permission), never
 * as the applicant: the portal only uploads the file and polls for the result (OnbPortalAiController).
 *
 * Bulk upload: a document still UNFILED is recognised first (OnbDocumentSorter), which adds sortedAs and sortConfidence.
 *
 * Result (Application_Document__c.Extracted_Json__c):
 *   { kind, label, fileName, contentDocumentId, expectedName, readAt, documentType, readable, matchesExpected,
 *     fields: { key: { value, confidence } }, issues: [text], checks: [{ code, severity, text, blocking }], error }
 */
public without sharing class OnbDocumentReader {
    public static final String STATUS_UPLOADED = 'Uploaded';
    public static final String STATUS_EXTRACTED = 'Extracted';
    public static final Decimal LOW_CONFIDENCE = 0.85;

    /** What can be read: document kind -> profile. Portal keys: passport (owner form) and Stage 2 requirement keys. */
    public class Profile {
        public String kind;
        public String label;
        public String description; // what the model is told to expect
        public List<String> fieldLines; // "key: meaning"
        public String expiryField; // past date -> blocking
        public String issuedField; // with maxAgeDays: too old -> warning
        public Integer maxAgeDays;
        public String nameField; // compared with the application
        public String nameAgainst; // person | company | corporate
        public Profile(String kind, String label, String description, List<String> fieldLines) {
            this.kind = kind;
            this.label = label;
            this.description = description;
            this.fieldLines = fieldLines;
        }
    }

    public static final Map<String, Profile> PROFILES = buildProfiles();

    private static Map<String, Profile> buildProfiles() {
        Map<String, Profile> m = new Map<String, Profile>();
        Profile p = new Profile('passport', 'Passport', 'Passport data page (the page with the photo and the machine-readable zone)', new List<String>{
            'lastName: surname',
            'firstName: given names',
            'nationality: nationality as printed',
            'sex: sex (M or F)',
            'dob: date of birth',
            'passport: passport number',
            'passportExpiry: date of expiry'
        });
        p.expiryField = 'passportExpiry';
        p.nameField = 'lastName';
        p.nameAgainst = 'person';
        m.put(p.kind, p);

        for (String k : new List<String>{ 'lease', 'flexiAgreement' }) {
            Profile l = new Profile(k, k == 'lease' ? 'Signed lease' : 'Flexi desk agreement', 'Signed lease, tenancy or flexi desk agreement for business premises', new List<String>{
                'tenantName: tenant or licensee (the company renting)',
                'landlordName: landlord or lessor',
                'premises: unit, office or desk and building',
                'startDate: start date of the term',
                'endDate: end date of the term',
                'signed: yes when signatures of both parties are visible, otherwise no'
            });
            l.expiryField = 'endDate';
            l.nameField = 'tenantName';
            l.nameAgainst = 'company';
            m.put(k, l);
        }

        Profile lic = new Profile('parentLicence', 'Parent company trade licence', 'Commercial or trade licence of a company', new List<String>{
            'companyName: licensed company name',
            'licenceNumber: licence or registration number',
            'issuingAuthority: issuing authority',
            'issueDate: date of issue',
            'expiryDate: date of expiry'
        });
        lic.expiryField = 'expiryDate';
        lic.nameField = 'companyName';
        lic.nameAgainst = 'corporate';
        m.put(lic.kind, lic);

        Profile gs = new Profile('goodStanding', 'Certificate of good standing', 'Certificate of good standing (incumbency) of a company', new List<String>{
            'companyName: company name',
            'registrationNumber: registration number',
            'issuingAuthority: issuing registry or authority',
            'issueDate: date of issue'
        });
        gs.issuedField = 'issueDate';
        gs.maxAgeDays = 90;
        gs.nameField = 'companyName';
        gs.nameAgainst = 'corporate';
        m.put(gs.kind, gs);

        Profile cd = new Profile('corpDocs', 'Corporate shareholder documents', 'Registration certificate or extract of a corporate shareholder', new List<String>{
            'companyName: company name',
            'registrationNumber: registration number',
            'country: country of registration',
            'issueDate: date of issue'
        });
        cd.nameField = 'companyName';
        cd.nameAgainst = 'corporate';
        m.put(cd.kind, cd);
        return m;
    }

    /* ------------------------------------------------------------------ reading */

    /** Reads every listed document that is still waiting. Model calls first, then one update (no DML before callouts). */
    public static void read(Set<Id> documentIds) {
        List<Application_Document__c> docs = [
            SELECT Id, Service_Request__c, Requirement_Key__c, Extracted_Json__c, Status__c,
                Service_Request__r.Application_Data__c, Service_Request__r.Name, Service_Request__r.Journey_Snapshot__c,
                Service_Request__r.Entity_Type__c, Service_Request__r.Holders__c, Service_Request__r.Facility__c, Service_Request__r.Regulated__c
            FROM Application_Document__c
            WHERE Id IN :documentIds AND Status__c = :STATUS_UPLOADED
        ];
        List<Application_Document__c> upd = new List<Application_Document__c>();
        List<Agent_Action_Audit__c> audit = new List<Agent_Action_Audit__c>();
        for (Application_Document__c d : docs) {
            Map<String, Object> meta = OnbAi.obj(parseQuietly(d.Extracted_Json__c));
            meta.remove('error'); // of an earlier attempt
            Boolean unfiled = d.Requirement_Key__c == OnbDocumentSorter.UNFILED;
            Profile p = PROFILES.get(d.Requirement_Key__c);
            Map<String, Object> result;
            try {
                if (p == null && !unfiled) {
                    throw new OnbException('This kind of document cannot be read automatically.');
                }
                Id cdId = OnbActionSupport.toId(OnbAi.text(meta.get('contentDocumentId')));
                if (unfiled) {
                    result = OnbDocumentSorter.sortAndRead(d.Service_Request__r, meta, cdId);
                } else {
                    Map<String, Object> answer = OnbAi.json(OnbAi.READ_DOCUMENT, new Map<String, Object>{
                        'document' => OnbAi.fileInput(cdId),
                        'documentKind' => p.description,
                        'fieldList' => String.join(p.fieldLines, '\n')
                    });
                    result = evaluate(p, answer, meta, OnbData.read(d.Service_Request__r.Application_Data__c), Date.today());
                }
            } catch (Exception e) {
                result = meta.clone();
                result.put('error', e instanceof OnbException ? e.getMessage() : 'The document could not be read.');
            }
            result.put('readAt', System.now().formatGmt('yyyy-MM-dd\'T\'HH:mm:ss\'Z\''));
            Boolean ok = result.get('error') == null;
            upd.add(new Application_Document__c(
                Id = d.Id,
                Status__c = ok ? STATUS_EXTRACTED : STATUS_UPLOADED,
                Confidence__c = ok ? toDecimal(result.get('minConfidence'), 0) : null,
                Extracted_Json__c = JSON.serialize(result).left(131072)
            ));
            Agent_Action_Audit__c a = OnbAuditService.entry('AiReadDocument', d.Service_Request__c, null, null, ok ? 'Success' : 'Error',
                (unfiled ? 'Bulk upload, recognised as ' + (result.get('sortedAs') == null ? 'nothing on the list' : result.get('sortedAs')) : p == null ? d.Requirement_Key__c : p.label) + ': ' + (ok ? checksSummary(result) : String.valueOf(result.get('error'))));
            a.Channel__c = 'System';
            a.Record_Id__c = d.Id;
            audit.add(a);
        }
        save(docs, upd);
        OnbAuditService.save(audit);
    }

    /** While the model was reading, the applicant may have filed a document elsewhere or deleted it: those results are dropped. */
    private static void save(List<Application_Document__c> before, List<Application_Document__c> results) {
        Map<Id, String> keyWhenRead = new Map<Id, String>();
        for (Application_Document__c d : before) {
            keyWhenRead.put(d.Id, d.Requirement_Key__c);
        }
        Map<Id, Application_Document__c> current = new Map<Id, Application_Document__c>(
            [SELECT Id, Requirement_Key__c FROM Application_Document__c WHERE Id IN :keyWhenRead.keySet() FOR UPDATE]
        );
        List<Application_Document__c> upd = new List<Application_Document__c>();
        for (Application_Document__c d : results) {
            if (current.containsKey(d.Id) && current.get(d.Id).Requirement_Key__c == keyWhenRead.get(d.Id)) {
                upd.add(d);
            }
        }
        if (!upd.isEmpty()) {
            update upd;
        }
    }

    /**
     * Turns the model's answer into the stored result and adds the rule checks.
     * @param meta  what the upload recorded (kind, fileName, contentDocumentId, expectedName)
     * @param data  the application's answers (names to compare with)
     */
    public static Map<String, Object> evaluate(Profile p, Map<String, Object> answer, Map<String, Object> meta, Map<String, Object> data, Date today) {
        Map<String, Object> out = meta.clone();
        out.put('kind', p.kind);
        out.put('recognisedOnly', p.fieldLines.isEmpty()); // nothing is read or checked for this kind
        out.put('label', p.label);
        out.put('documentType', OnbAi.text(answer.get('documentType')));
        Boolean readable = answer.get('readable') != false;
        Boolean matches = answer.get('matchesExpected') != false;
        out.put('readable', readable);
        out.put('matchesExpected', matches);

        Map<String, Object> fields = new Map<String, Object>();
        Decimal minConf = 1;
        Map<String, Object> raw = OnbAi.obj(answer.get('fields'));
        Set<String> allowed = new Set<String>();
        for (String line : p.fieldLines) {
            allowed.add(line.substringBefore(':').trim());
        }
        for (String k : raw.keySet()) {
            if (!allowed.contains(k)) {
                continue; // only the values this kind of document is read for
            }
            Map<String, Object> f = OnbAi.obj(raw.get(k));
            String v = OnbAi.text(f.get('value'));
            if (String.isBlank(v)) {
                continue;
            }
            Decimal c = toDecimal(f.get('confidence'), 0.5);
            c = Math.max(0, Math.min(1, c));
            minConf = Math.min(minConf, c);
            fields.put(k, new Map<String, Object>{ 'value' => v, 'confidence' => c });
        }
        out.put('fields', fields);
        out.put('minConfidence', fields.isEmpty() ? 0 : (minConf * 100).setScale(0));
        out.put('issues', OnbAi.texts(answer.get('issues')));

        List<Map<String, Object>> checks = new List<Map<String, Object>>();
        if (!readable || (fields.isEmpty() && !p.fieldLines.isEmpty())) {
            checks.add(check('UNREADABLE', 'warning', 'The document could not be read. Upload a sharper photo or scan with the whole page visible.', false));
        }
        if (!matches) {
            checks.add(check('WRONG_DOCUMENT', 'critical', 'This file does not look like the document asked for here: ' + p.label + '.', true));
        }
        if (p.expiryField != null) {
            Date exp = OnbAi.isoDate(value(fields, p.expiryField));
            if (exp != null && exp < today) {
                checks.add(check('EXPIRED', 'critical', 'Expired on ' + OnbAi.fmt(exp) + '. Upload a current, valid document.', true));
            } else if (exp != null && exp < today.addMonths(6)) {
                checks.add(check('EXPIRES_SOON', 'warning', 'Expires on ' + OnbAi.fmt(exp) + ' - less than 6 months from now.', false));
            }
        }
        if (p.issuedField != null && p.maxAgeDays != null) {
            Date issued = OnbAi.isoDate(value(fields, p.issuedField));
            if (issued != null && issued.daysBetween(today) > p.maxAgeDays) {
                checks.add(check('TOO_OLD', 'warning', 'Issued on ' + OnbAi.fmt(issued) + ' - more than ' + p.maxAgeDays + ' days ago. A recent certificate is required.', false));
            }
        }
        if (p.kind == 'lease' || p.kind == 'flexiAgreement') {
            String signed = value(fields, 'signed');
            if (signed != null && signed.toLowerCase().startsWith('n')) {
                checks.add(check('NOT_SIGNED', 'warning', 'Signatures of both parties are not visible.', false));
            }
        }
        if (p.nameField != null && value(fields, p.nameField) != null) {
            Map<String, Object> nameCheck = nameCheck(p, value(fields, p.nameField), OnbAi.text(meta.get('expectedName')), data);
            if (nameCheck != null) {
                checks.add(nameCheck);
            }
        }
        for (String k : fields.keySet()) {
            Decimal c = (Decimal) ((Map<String, Object>) fields.get(k)).get('confidence');
            if (c < LOW_CONFIDENCE) {
                checks.add(check('LOW_CONFIDENCE', 'info', 'Some values were hard to read - check them against the document.', false));
                break;
            }
        }
        out.put('checks', checks);
        return out;
    }

    /** The name on the document against the application: the owner being added, the proposed company names or the corporate shareholders. */
    private static Map<String, Object> nameCheck(Profile p, String onDoc, String expected, Map<String, Object> data) {
        List<String> candidates = new List<String>();
        if (p.nameAgainst == 'person') {
            if (String.isNotBlank(expected)) {
                candidates.add(expected);
            }
        } else if (p.nameAgainst == 'company') {
            for (String k : new List<String>{ 'name1En', 'name2En', 'name3En', 'branchName' }) {
                if (data.get(k) != null && String.isNotBlank(String.valueOf(data.get(k)))) {
                    candidates.add(String.valueOf(data.get(k)));
                }
            }
        } else {
            candidates.addAll(corporateNames(data));
            if (String.isNotBlank(expected)) {
                candidates.add(expected);
            }
        }
        if (candidates.isEmpty()) {
            return null;
        }
        for (String c : candidates) {
            if (sameName(onDoc, c) || (p.nameAgainst == 'person' && namesOverlap(onDoc, c))) {
                return null;
            }
        }
        String against = p.nameAgainst == 'person' ? 'the owner’s name (' + candidates[0] + ')'
            : p.nameAgainst == 'company' ? 'the proposed company names' : 'any corporate shareholder in the application';
        return check('NAME_MISMATCH', 'warning', 'The name on the document (' + onDoc + ') does not match ' + against + '.', false);
    }

    public static List<String> corporateNames(Map<String, Object> data) {
        List<String> out = new List<String>();
        Map<String, Object> own = OnbAi.obj(data.get('ownership'));
        for (Object o : OnbAi.items(own.get('rows'))) {
            Map<String, Object> r = OnbAi.obj(o);
            if (r.get('kind') == 'corporate') {
                Map<String, Object> d = OnbAi.obj(r.get('d'));
                if (d.get('corporateName') != null) {
                    out.add(String.valueOf(d.get('corporateName')));
                }
                if (r.get('name') != null) {
                    out.add(String.valueOf(r.get('name')));
                }
            }
        }
        for (String k : new List<String>{ 'parentName', 'parentCompany', 'parentCompanyName' }) {
            if (data.get(k) != null) {
                out.add(String.valueOf(data.get(k)));
            }
        }
        return out;
    }

    /* ------------------------------------------------------------------ names */

    private static final Set<String> NOISE = new Set<String>{
        'llc', 'fz', 'fze', 'fzco', 'fzllc', 'ltd', 'limited', 'inc', 'co', 'company', 'plc', 'llp', 'the', 'and', 'of', 'l', 'l.l.c', 'sole', 'establishment', 'branch'
    };

    /** Same name, ignoring case, punctuation, word order and legal-form words (FZ-LLC, Ltd ...). */
    public static Boolean sameName(String a, String b) {
        Set<String> x = tokens(a);
        Set<String> y = tokens(b);
        if (x.isEmpty() || y.isEmpty()) {
            return false;
        }
        if (x.equals(y) || x.containsAll(y) || y.containsAll(x)) {
            return true;
        }
        Set<String> both = x.clone();
        both.retainAll(y);
        Set<String> all = x.clone();
        all.addAll(y);
        return (Decimal) both.size() / all.size() >= 0.6;
    }

    /** A person's surname on the document appears in the name typed in the form. */
    private static Boolean namesOverlap(String a, String b) {
        Set<String> x = tokens(a);
        x.retainAll(tokens(b));
        return !x.isEmpty();
    }

    public static Set<String> tokens(String s) {
        Set<String> out = new Set<String>();
        if (String.isBlank(s)) {
            return out;
        }
        for (String t : s.toLowerCase().replaceAll('[^a-z0-9\\u0600-\\u06FF ]', ' ').split('\\s+')) {
            if (String.isNotBlank(t) && !NOISE.contains(t)) {
                out.add(t);
            }
        }
        return out;
    }

    /* ------------------------------------------------------------------ helpers */

    public static Map<String, Object> check(String code, String severity, String text, Boolean blocking) {
        return new Map<String, Object>{ 'code' => code, 'severity' => severity, 'text' => text, 'blocking' => blocking };
    }

    public static String value(Map<String, Object> fields, String key) {
        Object f = fields.get(key);
        return f instanceof Map<String, Object> ? OnbAi.text(((Map<String, Object>) f).get('value')) : null;
    }

    private static String checksSummary(Map<String, Object> result) {
        List<String> codes = new List<String>();
        for (Object o : OnbAi.items(JSON.deserializeUntyped(JSON.serialize(result.get('checks'))))) {
            codes.add(String.valueOf(OnbAi.obj(o).get('code')));
        }
        return codes.isEmpty() ? 'read, no problems found' : 'read, checks: ' + String.join(codes, ', ');
    }

    public static Decimal toDecimal(Object v, Decimal fallback) {
        try {
            return v == null ? fallback : Decimal.valueOf(String.valueOf(v));
        } catch (Exception e) {
            return fallback;
        }
    }

    public static Object parseQuietly(String raw) {
        try {
            return String.isBlank(raw) ? null : JSON.deserializeUntyped(raw);
        } catch (Exception e) {
            return null;
        }
    }
}

/**
 * Bulk upload: the applicant drops all Stage 2 files at once and each one is recognised, read and filed.
 *
 * The documents to choose from are the ones this application needs: the journey the request was submitted with, with
 * its conditions evaluated on the server - never a list sent by the browser. One call of Onb_Sort_Document names the
 * type and reads its values; OnbDocumentReader then runs the same rule checks as for a single upload.
 *
 * An uploaded file waits as Requirement_Key__c = UNFILED until the portal files it (OnbPortalAiController.fileDocument).
 * Unfiled documents are not part of the application: the officer's copilot leaves them out.
 */
public without sharing class OnbDocumentSorter {
    public static final String UNFILED = 'unfiled';
    /** The catch-all slot: the applicant may choose it, the model may not. */
    @TestVisible
    private static final String CATCH_ALL = 'additional';

    public class DocType {
        public String key;
        public String label;
        public String description;
    }

    /** The Stage 2 documents this application needs, by key, in journey order. Needs the fields of OnbDocumentReader's queries. */
    public static Map<String, DocType> typesFor(Service_Request__c r) {
        Map<String, DocType> out = new Map<String, DocType>();
        Map<String, Object> ctx = OnbData.context(r);
        Map<String, Object> journey = OnbAi.obj(OnbDocumentReader.parseQuietly(OnbJourneyService.forRequest(r)));
        for (Object s : OnbAi.items(OnbAi.obj(journey.get('DEFINITION')).get('steps'))) {
            Map<String, Object> step = OnbAi.obj(s);
            if (step.get('uploads') == null || !applies(step.get('when'), ctx)) {
                continue;
            }
            for (Object u : OnbAi.items(step.get('uploads'))) {
                Map<String, Object> up = OnbAi.obj(u);
                if (!applies(up.get('when'), ctx)) {
                    continue;
                }
                DocType t = new DocType();
                t.key = OnbAi.text(up.get('key'));
                t.label = OnbAi.text(up.get('label'));
                t.description = OnbAi.text(up.get('description'));
                out.put(t.key, t);
            }
        }
        return out;
    }

    private static Boolean applies(Object whenRule, Map<String, Object> ctx) {
        return whenRule == null || OnbRules.matches(JSON.serialize(whenRule), ctx);
    }

    /** What to read and check for a type; types without a reading profile are only recognised. */
    public static OnbDocumentReader.Profile profileOf(DocType t) {
        return OnbDocumentReader.PROFILES.containsKey(t.key)
            ? OnbDocumentReader.PROFILES.get(t.key)
            : new OnbDocumentReader.Profile(t.key, t.label, t.description, new List<String>());
    }

    /** The choices given to the model: key, name, description and the values to read. */
    @TestVisible
    private static String describe(Map<String, DocType> types) {
        List<String> lines = new List<String>();
        for (DocType t : types.values()) {
            if (t.key == CATCH_ALL) {
                continue;
            }
            OnbDocumentReader.Profile p = profileOf(t);
            lines.add('* ' + t.key + ' = ' + t.label + (String.isBlank(t.description) ? '' : '. ' + t.description));
            lines.add('  values to read: ' + (p.fieldLines.isEmpty() ? 'none' : String.join(p.fieldLines, '; ')));
        }
        return String.join(lines, '\n');
    }

    /** Recognises and reads one unfiled document. The result carries sortedAs (a key this application needs, or null) and sortConfidence. */
    public static Map<String, Object> sortAndRead(Service_Request__c r, Map<String, Object> meta, Id contentDocumentId) {
        Map<String, DocType> types = typesFor(r);
        Map<String, Object> answer = OnbAi.json(OnbAi.SORT_DOCUMENT, new Map<String, Object>{
            'document' => OnbAi.fileInput(contentDocumentId),
            'documentTypes' => describe(types)
        });
        return result(types, answer, meta, OnbData.read(r.Application_Data__c), Date.today());
    }

    @TestVisible
    private static Map<String, Object> result(Map<String, DocType> types, Map<String, Object> answer, Map<String, Object> meta, Map<String, Object> data, Date today) {
        String key = OnbAi.text(answer.get('type'));
        DocType t = key == CATCH_ALL ? null : types.get(key);
        Map<String, Object> out;
        if (t == null) {
            out = meta.clone();
            out.put('documentType', OnbAi.text(answer.get('documentType')));
            out.put('readable', answer.get('readable') != false);
            out.put('checks', new List<Object>());
            out.put('sortedAs', null);
            out.put('sortConfidence', 0);
            return out;
        }
        Map<String, Object> read = answer.clone();
        read.put('matchesExpected', true); // the type was chosen from the document itself
        out = OnbDocumentReader.evaluate(profileOf(t), read, meta, data, today);
        out.put('sortedAs', t.key);
        out.put('sortConfidence', Math.max(0, Math.min(1, OnbDocumentReader.toDecimal(answer.get('confidence'), 0))));
        return out;
    }
}

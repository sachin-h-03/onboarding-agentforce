/**
 * One place that calls the Einstein prompt templates (Prompt Builder, through the Einstein Trust Layer).
 *
 * Every caller passes the template's API name and its inputs; text inputs are plain strings, a file input is a
 * ContentDocument id (OnbAi.fileInput). The model is asked for JSON; json() strips the markdown fences models like to
 * add and parses it, so callers work with maps.
 *
 * Templates used: Onb_Read_Document (P4), Onb_Sort_Document (bulk upload), Onb_Explain_Return_Item (P6), Onb_Officer_Summary (I1),
 * Onb_Consistency_Review (I2). They live in genAiPromptTemplates/ and can be tuned in Prompt Builder.
 *
 * Tests cannot call the model: they set OnbAi.mocks (template name -> response text) instead.
 */
public without sharing class OnbAi {
    public static final String READ_DOCUMENT = 'Onb_Read_Document';
    public static final String SORT_DOCUMENT = 'Onb_Sort_Document';
    public static final String EXPLAIN_ITEM = 'Onb_Explain_Return_Item';
    public static final String OFFICER_SUMMARY = 'Onb_Officer_Summary';
    public static final String CONSISTENCY_REVIEW = 'Onb_Consistency_Review';

    @TestVisible
    private static Map<String, String> mocks = new Map<String, String>();

    /** A file input: the template reads the file itself (multimodal model). */
    public class FileInput {
        public Id contentDocumentId;
        public FileInput(Id contentDocumentId) {
            this.contentDocumentId = contentDocumentId;
        }
    }

    public static FileInput fileInput(Id contentDocumentId) {
        return new FileInput(contentDocumentId);
    }

    /** The template's answer as text. Throws OnbException when the model cannot be reached. */
    public static String generate(String templateName, Map<String, Object> inputs) {
        if (Test.isRunningTest()) {
            if (!mocks.containsKey(templateName)) {
                throw new OnbException('No test response for ' + templateName);
            }
            return mocks.get(templateName);
        }
        try {
            ConnectApi.EinsteinPromptTemplateGenerationsRepresentation res = ConnectApi.EinsteinLLM.generateMessagesForPromptTemplate(templateName, request(inputs));
            if (res == null || res.generations == null || res.generations.isEmpty() || String.isBlank(res.generations[0].text)) {
                throw new OnbException('The AI service returned no answer.');
            }
            return res.generations[0].text;
        } catch (OnbException e) {
            throw e;
        } catch (Exception e) {
            throw new OnbException('The AI service could not be reached: ' + e.getMessage());
        }
    }

    /** The Connect API request: files are passed by id, everything else as text. */
    @TestVisible
    private static ConnectApi.EinsteinPromptTemplateGenerationsInput request(Map<String, Object> inputs) {
        ConnectApi.EinsteinPromptTemplateGenerationsInput req = new ConnectApi.EinsteinPromptTemplateGenerationsInput();
        Map<String, ConnectApi.WrappedValue> params = new Map<String, ConnectApi.WrappedValue>();
        for (String k : inputs.keySet()) {
            ConnectApi.WrappedValue v = new ConnectApi.WrappedValue();
            Object raw = inputs.get(k);
            v.value = raw instanceof FileInput ? (Object) new Map<String, String>{ 'id' => ((FileInput) raw).contentDocumentId } : (Object) (raw == null ? '' : String.valueOf(raw));
            params.put('Input:' + k, v);
        }
        req.inputParams = params;
        req.isPreview = false;
        req.additionalConfig = new ConnectApi.EinsteinLlmAdditionalConfigInput();
        req.additionalConfig.applicationName = 'PromptTemplateGenerationsInvocable';
        return req;
    }

    /** The template's answer parsed as a JSON object. */
    public static Map<String, Object> json(String templateName, Map<String, Object> inputs) {
        return parse(generate(templateName, inputs));
    }

    /** Parses a model answer: strips ```json fences and any text around the outermost object. */
    public static Map<String, Object> parse(String text) {
        String t = text == null ? '' : text.trim();
        Integer a = t.indexOf('{');
        Integer b = t.lastIndexOf('}');
        if (a < 0 || b <= a) {
            throw new OnbException('The AI answer was not in the expected format.');
        }
        try {
            Object parsed = JSON.deserializeUntyped(t.substring(a, b + 1));
            if (parsed instanceof Map<String, Object>) {
                return (Map<String, Object>) parsed;
            }
        } catch (Exception e) {
            // reported below
        }
        throw new OnbException('The AI answer was not in the expected format.');
    }

    /* ---------------- small readers for parsed answers ---------------- */

    public static String text(Object v) {
        return v == null ? null : String.valueOf(v).trim();
    }

    public static List<String> texts(Object v) {
        List<String> out = new List<String>();
        if (v instanceof List<Object>) {
            for (Object o : (List<Object>) v) {
                if (o != null && String.isNotBlank(String.valueOf(o))) {
                    out.add(String.valueOf(o).trim());
                }
            }
        }
        return out;
    }

    public static Map<String, Object> obj(Object v) {
        return v instanceof Map<String, Object> ? (Map<String, Object>) v : new Map<String, Object>();
    }

    public static List<Object> items(Object v) {
        return v instanceof List<Object> ? (List<Object>) v : new List<Object>();
    }

    /** 10 Feb 2024 - the same in every user locale. */
    public static String fmt(Date d) {
        return d == null ? '' : Datetime.newInstanceGmt(d, Time.newInstance(12, 0, 0, 0)).formatGmt('d MMM yyyy');
    }

    /** "1988-11-23" -> Date, else null. */
    public static Date isoDate(Object v) {
        String s = text(v);
        if (String.isBlank(s) || !Pattern.matches('\\d{4}-\\d{2}-\\d{2}', s)) {
            return null;
        }
        try {
            return Date.valueOf(s);
        } catch (Exception e) {
            return null;
        }
    }
}

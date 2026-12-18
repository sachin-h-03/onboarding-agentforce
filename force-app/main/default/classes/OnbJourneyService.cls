/**
 * Builds the portal's journey from custom metadata: the service, its stages, the set-up questions, steps, sections,
 * fields, options, documents and fees, and the activity catalogue (Business_Activity__c records).
 *
 * The result has the shape of the exports of the LWC module c/onbServiceConfig (SERVICE, STAGE_INFO, QUESTIONS,
 * DEFINITION, OFFICER_FIELDS, ...), so the portal and the Authority's review screen render it without translation,
 * and scripts/onb/pull-journey.mjs writes the same JSON as journeySeed.js for guests and the static build.
 *
 * A request keeps the journey it was submitted with (Journey_Snapshot__c), so the Authority reviews, and the applicant
 * corrects, what the applicant saw - a later change to the metadata applies to new applications.
 */
public inherited sharing class OnbJourneyService {
    private static String liveCache;

    /** The current journey as JSON, with its version; null when no service is configured. Built once per transaction. */
    public static String liveJson() {
        if (liveCache == null) {
            Map<String, Object> journey = build();
            if (journey == null) {
                return null;
            }
            String body = JSON.serialize(journey);
            journey.put('version', versionOf(body));
            liveCache = JSON.serialize(journey);
        }
        return liveCache;
    }

    /** The journey a request uses: the one it was submitted with, else the current one. */
    public static String forRequest(Service_Request__c r) {
        return r != null && String.isNotBlank(r.Journey_Snapshot__c) ? r.Journey_Snapshot__c : liveJson();
    }

    /**
     * Keeps the current journey on a request about to be submitted (once: a resubmission keeps the first one).
     * stored: the request as stored, with Journey_Version__c; upd: the update being prepared.
     */
    public static void snapshot(Service_Request__c stored, Service_Request__c upd) {
        if (String.isNotBlank(stored.Journey_Version__c)) {
            return;
        }
        String live = liveJson();
        if (live == null) {
            return;
        }
        upd.Journey_Snapshot__c = live;
        upd.Journey_Version__c = (String) ((Map<String, Object>) JSON.deserializeUntyped(live)).get('version');
    }

    public static String versionOf(String body) {
        return EncodingUtil.convertToHex(Crypto.generateDigest('MD5', Blob.valueOf(body))).left(16);
    }

    /* ------------------------------------------------------------------ build */

    public static Map<String, Object> build() {
        Onb_Service__mdt svc = OnbConfig.service();
        if (svc == null) {
            return null;
        }
        Map<String, Object> j = new Map<String, Object>();
        j.put('SERVICE', service(svc));
        j.put('STAGE_INFO', stages());

        List<String> countries = new List<String>();
        List<String> gcc = new List<String>();
        for (Onb_Option__mdt o : OnbConfig.options('countries')) {
            countries.add(o.Value__c);
            if (tags(o).contains('gcc')) {
                gcc.add(o.Value__c);
            }
        }
        j.put('COUNTRIES', countries);
        j.put('GCC', gcc);
        List<Object> dial = new List<Object>();
        for (Onb_Option__mdt o : OnbConfig.options('dial')) {
            dial.add(new Map<String, Object>{ 'v' => o.Value__c, 'l' => OnbConfig.optionLabel(o) });
        }
        j.put('DIAL', dial);
        j.put('ROLES', values(OnbConfig.options('roles')));

        Map<String, Onb_Entity_Type__mdt> entities = OnbConfig.entityTypes();
        j.put('QUESTIONS', questions(entities));
        Map<String, Object> facility = new Map<String, Object>();
        for (Onb_Option__mdt o : OnbConfig.options(OnbConfig.driverList('facility'))) {
            facility.put(o.Value__c, OnbConfig.optionLabel(o));
        }
        j.put('FACILITY_LABEL', facility);
        j.put('DOCUMENT_DEFAULTS', new Map<String, Object>{ 'accept' => csv(svc.Doc_Accept__c), 'maxSizeMb' => num(svc.Doc_Max_Size_Mb__c) });

        Map<String, List<Onb_Field_Rule__mdt>> byForm = new Map<String, List<Onb_Field_Rule__mdt>>();
        for (Onb_Field_Rule__mdt f : OnbConfig.allFieldRules()) {
            String form = String.isBlank(f.Form__c) ? OnbConfig.FORM_STEP : f.Form__c;
            if (!byForm.containsKey(form)) {
                byForm.put(form, new List<Onb_Field_Rule__mdt>());
            }
            byForm.get(form).add(f);
        }
        j.put('DEFINITION', definition(svc, entities, byForm.get(OnbConfig.FORM_STEP)));

        List<String> appliesTo = new List<String>();
        for (Onb_Entity_Type__mdt e : entities.values()) {
            if (e.Requires_Name_Approval__c) {
                appliesTo.add(e.Code__c);
            }
        }
        appliesTo.sort();
        j.put('NAME_APPROVAL', new Map<String, Object>{
            'authority' => svc.Name_Authority__c, 'appliesTo' => appliesTo, 'reservationDays' => num(svc.Name_Reservation_Days__c) });
        j.put('NOTARIZATION_SERVICE', new Map<String, Object>{
            'code' => svc.Notary_Code__c, 'name' => svc.Notary_Name__c, 'processingTime' => svc.Notary_Processing_Time__c,
            'description' => svc.Notary_Description__c, 'activeStatuses' => lines(svc.Notary_Active_Statuses__c),
            'slotCount' => num(svc.Notary_Slot_Count__c), 'slotVenue' => svc.Notary_Slot_Venue__c,
            'slotDuration' => svc.Notary_Slot_Duration__c, 'slotNote' => svc.Notary_Slot_Note__c });
        j.put('OFFICER_FIELDS', fields(byForm.get('officer')));
        j.put('UBO_FIELDS', fields(byForm.get('ubo')));
        List<Object> pay = fields(byForm.get('payment'));
        j.put('PAYMENT_FIELD', pay.isEmpty() ? null : pay[0]);
        j.put('PRICING', pricing(svc));
        List<Object> activities = activities();
        if (!activities.isEmpty()) {
            j.put('ACTIVITIES', activities); // none deployed: the portal keeps its built-in catalogue
        }
        Map<String, Object> guide = new Map<String, Object>();
        for (Onb_Step__mdt st : OnbConfig.steps()) {
            if (String.isNotBlank(st.Guideline_Key__c)) {
                guide.put(st.Step_Key__c, st.Guideline_Key__c);
            }
        }
        j.put('STEP_GUIDE', guide);
        return j;
    }

    private static Map<String, Object> service(Onb_Service__mdt s) {
        Map<String, Object> m = new Map<String, Object>{
            'key' => s.Service_Key__c, 'code' => s.Code__c, 'name' => s.Service_Name__c, 'applicationType' => s.Application_Type__c,
            'category' => s.Category__c, 'icon' => s.Icon__c, 'description' => s.Description__c, 'processingTime' => s.Processing_Time__c,
            'feeLabel' => s.Fee_Label__c, 'instructions' => s.Instructions__c, 'beforeYouStart' => lines(s.Before_You_Start__c),
            'submissionRequirements' => lines(s.Submission_Requirements__c), 'afterSubmit' => s.After_Submit__c
        };
        put(m, 'descriptionAr', s.Description_Ar__c);
        put(m, 'instructionsAr', s.Instructions_Ar__c);
        put(m, 'afterSubmitAr', s.After_Submit_Ar__c);
        return m;
    }

    private static Map<String, Object> stages() {
        Map<String, Object> out = new Map<String, Object>();
        for (Onb_Stage__mdt s : OnbConfig.stages()) {
            Integer n = Integer.valueOf(s.Stage_Number__c);
            Map<String, Object> m = new Map<String, Object>{
                'n' => n, 'short' => s.Short_Label__c, 'title' => s.Title__c, 'label' => s.Short_Label__c + ' · ' + s.Title__c, 'desc' => s.Description__c };
            put(m, 'descAr', s.Description_Ar__c);
            out.put(String.valueOf(n), m);
        }
        return out;
    }

    private static List<Object> questions(Map<String, Onb_Entity_Type__mdt> entities) {
        List<Object> out = new List<Object>();
        for (Onb_Driver__mdt d : OnbConfig.drivers()) {
            List<Object> opts = new List<Object>();
            for (Onb_Option__mdt o : OnbConfig.options(OnbConfig.driverList(d.Driver_Key__c))) {
                Map<String, Object> m = new Map<String, Object>{ 'v' => o.Value__c, 'label' => OnbConfig.optionLabel(o) };
                put(m, 'icon', o.Icon__c);
                put(m, 'desc', o.Description__c);
                if (d.Driver_Key__c == 'entity' && entities.containsKey(o.Value__c)) {
                    put(m, 'legal', entities.get(o.Value__c).Legal_Form__c);
                }
                List<String> adds = lines(o.Adds__c);
                if (!adds.isEmpty()) {
                    m.put('adds', adds);
                }
                opts.add(m);
            }
            Map<String, Object> q = new Map<String, Object>{ 'key' => d.Driver_Key__c, 'title' => d.Title__c };
            put(q, 'help', d.Help__c);
            put(q, 'when', whenOf(d.When_Json__c));
            q.put('options', opts);
            out.add(q);
        }
        return out;
    }

    private static Map<String, Object> definition(Onb_Service__mdt svc, Map<String, Onb_Entity_Type__mdt> entities, List<Onb_Field_Rule__mdt> stepFields) {
        Map<String, List<Onb_Section__mdt>> sectionsByStep = new Map<String, List<Onb_Section__mdt>>();
        for (Onb_Section__mdt s : OnbConfig.sections()) {
            if (!sectionsByStep.containsKey(s.Step_Key__c)) {
                sectionsByStep.put(s.Step_Key__c, new List<Onb_Section__mdt>());
            }
            sectionsByStep.get(s.Step_Key__c).add(s);
        }
        Map<String, List<Onb_Field_Rule__mdt>> fieldsBySection = new Map<String, List<Onb_Field_Rule__mdt>>();
        for (Onb_Field_Rule__mdt f : stepFields == null ? new List<Onb_Field_Rule__mdt>() : stepFields) {
            String k = f.Step_Key__c + '|' + f.Section_Key__c;
            if (!fieldsBySection.containsKey(k)) {
                fieldsBySection.put(k, new List<Onb_Field_Rule__mdt>());
            }
            fieldsBySection.get(k).add(f);
        }
        Map<String, List<Onb_Document_Rule__mdt>> docsByStep = new Map<String, List<Onb_Document_Rule__mdt>>();
        for (Onb_Document_Rule__mdt d : OnbConfig.documentRules()) {
            if (!docsByStep.containsKey(d.Step_Key__c)) {
                docsByStep.put(d.Step_Key__c, new List<Onb_Document_Rule__mdt>());
            }
            docsByStep.get(d.Step_Key__c).add(d);
        }
        Map<String, Object> roleRulesBy = new Map<String, Object>();
        List<String> codes = new List<String>(entities.keySet());
        codes.sort();
        for (String c : codes) {
            roleRulesBy.put(c, OnbSetupService.roleRules(entities.get(c)));
        }

        List<Object> steps = new List<Object>();
        List<Object> groups = new List<Object>();
        Map<String, Map<String, Object>> groupByKey = new Map<String, Map<String, Object>>();
        for (Onb_Step__mdt st : OnbConfig.steps()) {
            Map<String, Object> m = new Map<String, Object>{ 'key' => st.Step_Key__c, 'title' => st.Title__c };
            put(m, 'desc', st.Description__c);
            m.put('type', st.Step_Type__c);
            if (st.Stage__c != null && st.Stage__c != 1) {
                m.put('stage', Integer.valueOf(st.Stage__c));
            }
            put(m, 'when', whenOf(st.When_Json__c));
            put(m, 'intro', st.Intro__c);
            if (st.Assumed__c) {
                m.put('assumed', true);
            }
            put(m, 'titleBy', parse(st.Title_By_Json__c));
            if (st.Step_Type__c == 'officers') {
                m.put('roleRulesBy', roleRulesBy);
            }
            if (sectionsByStep.containsKey(st.Step_Key__c)) {
                List<Object> secs = new List<Object>();
                for (Onb_Section__mdt s : sectionsByStep.get(st.Step_Key__c)) {
                    secs.add(section(s, fieldsBySection.get(st.Step_Key__c + '|' + s.Section_Key__c)));
                }
                m.put('sections', secs);
            }
            if (docsByStep.containsKey(st.Step_Key__c)) {
                List<Object> ups = new List<Object>();
                for (Onb_Document_Rule__mdt d : docsByStep.get(st.Step_Key__c)) {
                    ups.add(upload(d));
                }
                m.put('uploads', ups);
            }
            steps.add(m);

            if (String.isNotBlank(st.Group_Key__c)) {
                Map<String, Object> g = groupByKey.get(st.Group_Key__c);
                if (g == null) {
                    g = new Map<String, Object>{ 'key' => st.Group_Key__c, 'title' => st.Group_Title__c };
                    put(g, 'desc', st.Group_Desc__c);
                    g.put('steps', new List<Object>());
                    groupByKey.put(st.Group_Key__c, g);
                    groups.add(g);
                }
                ((List<Object>) g.get('steps')).add(st.Step_Key__c);
            }
        }
        return new Map<String, Object>{
            'key' => svc.Service_Key__c,
            'title' => svc.Service_Name__c,
            'sections' => groups,
            'numbering' => new Map<String, Object>{
                'pad' => svc.Number_Pad__c == null ? 2 : num(svc.Number_Pad__c),
                'separator' => String.isBlank(svc.Number_Separator__c) ? '.' : svc.Number_Separator__c },
            'steps' => steps
        };
    }

    private static Map<String, Object> section(Onb_Section__mdt s, List<Onb_Field_Rule__mdt> secFields) {
        Map<String, Object> m = new Map<String, Object>{ 'key' => s.Section_Key__c, 'title' => s.Title__c };
        put(m, 'desc', s.Description__c);
        put(m, 'when', whenOf(s.When_Json__c));
        if (String.isNotBlank(s.Alert_Kind__c)) {
            Map<String, Object> a = new Map<String, Object>{ 'kind' => s.Alert_Kind__c };
            put(a, 'linkLabel', s.Alert_Link_Label__c);
            put(a, 'linkAct', s.Alert_Link_Act__c);
            put(a, 'text', s.Alert_Text__c);
            m.put('alert', a);
        }
        if (secFields != null && !secFields.isEmpty()) {
            m.put('fields', fields(secFields));
        }
        return m;
    }

    @TestVisible
    private static List<Object> fields(List<Onb_Field_Rule__mdt> rules) {
        List<Object> out = new List<Object>();
        for (Onb_Field_Rule__mdt f : rules == null ? new List<Onb_Field_Rule__mdt>() : rules) {
            out.add(field(f));
        }
        return out;
    }

    private static Map<String, Object> field(Onb_Field_Rule__mdt f) {
        Map<String, Object> m = new Map<String, Object>{ 'name' => f.Field_Name__c, 'label' => f.Label__c, 'type' => f.Field_Type__c };
        if (f.Required__c) {
            m.put('required', true);
        }
        if (f.Read_Only__c) {
            m.put('readOnly', true);
        }
        put(m, 'span', num(f.Span__c));
        put(m, 'derived', f.Derived__c);
        put(m, 'placeholder', f.Placeholder__c);
        put(m, 'help', f.Help__c);
        put(m, 'maxlength', num(f.Max_Length__c));
        put(m, 'minlength', num(f.Min_Length__c));
        put(m, 'min', num(f.Min_Value__c));
        put(m, 'max', num(f.Max_Value__c));
        if (f.Max_Today__c) {
            m.put('maxToday', true);
        }
        put(m, 'default', f.Default_Value__c);
        put(m, 'rule', f.Validation_Rule__c);
        put(m, 'dir', f.Text_Direction__c);
        if (String.isNotBlank(f.Name_Check_Ar__c)) {
            m.put('nameCheck', new Map<String, Object>{ 'ar' => f.Name_Check_Ar__c, 'label' => f.Name_Check_Label__c });
        }
        put(m, 'translitOf', f.Translit_Of__c);
        put(m, 'dialField', f.Dial_Field__c);
        if (String.isNotBlank(f.Options_List__c)) {
            List<Onb_Option__mdt> opts = OnbConfig.options(f.Options_List__c);
            if (String.isNotBlank(f.Options_By_Field__c)) {
                Map<String, Object> byParent = new Map<String, Object>();
                for (Onb_Option__mdt o : opts) {
                    if (!byParent.containsKey(o.Parent_Value__c)) {
                        byParent.put(o.Parent_Value__c, new List<Object>());
                    }
                    ((List<Object>) byParent.get(o.Parent_Value__c)).add(fieldOption(o));
                }
                m.put('optionsBy', new Map<String, Object>{ 'field' => f.Options_By_Field__c, 'map' => byParent });
            } else {
                List<Object> flat = new List<Object>();
                for (Onb_Option__mdt o : opts) {
                    flat.add(fieldOption(o));
                }
                m.put('options', flat);
            }
        }
        put(m, 'placeholderBy', f.Placeholder_By__c);
        put(m, 'text', f.Checkbox_Text__c);
        put(m, 'when', whenOf(f.Own_When_Json__c));
        put(m, 'showIf', parse(f.Show_If_Json__c));
        return m;
    }

    /** A field option as the portal renders it: the value, and a description under radio choices. */
    private static Map<String, Object> fieldOption(Onb_Option__mdt o) {
        Map<String, Object> m = new Map<String, Object>{ 'v' => o.Value__c };
        put(m, 'd', o.Description__c);
        return m;
    }

    private static Map<String, Object> upload(Onb_Document_Rule__mdt d) {
        Map<String, Object> m = new Map<String, Object>{ 'key' => d.Requirement_Key__c, 'label' => d.Label__c, 'required' => d.Required__c };
        put(m, 'when', whenOf(d.Own_When_Json__c));
        put(m, 'description', d.Description__c);
        List<String> accept = csv(d.Accept__c);
        if (!accept.isEmpty()) {
            m.put('accept', accept);
        }
        put(m, 'maxSizeMb', num(d.Max_Size_Mb__c));
        return m;
    }

    private static Map<String, Object> pricing(Onb_Service__mdt svc) {
        Map<String, Object> p = new Map<String, Object>{
            'currency' => svc.Currency_Code__c, 'vatRate' => svc.Vat_Rate__c == null ? 0 : svc.Vat_Rate__c, 'note' => svc.Pricing_Note__c };
        Map<String, Object> licence = new Map<String, Object>();
        Map<String, Object> licenceLabel = new Map<String, Object>();
        for (Onb_Fee__mdt f : OnbConfig.fees()) {
            if (f.Fee_Key__c == 'ner') {
                p.put('nerFee', num(f.Amount__c));
                p.put('nerLabel', f.Label__c);
            } else if (f.Fee_Key__c == 'extra_activity') {
                p.put('includedActivities', num(f.Included_Count__c));
                p.put('extraActivity', num(f.Amount__c));
            } else if (f.Fee_Key__c == 'licence' && String.isNotBlank(f.Entity_Type__c)) {
                licence.put(f.Entity_Type__c, num(f.Amount__c));
                licenceLabel.put(f.Entity_Type__c, f.Label__c);
                p.put('licenceWaivedYears', num(f.Waived_Years__c));
            }
        }
        p.put('licence', licence);
        p.put('licenceLabel', licenceLabel);
        return p;
    }

    /**
     * The activity catalogue. Read in system mode: it is the public list of licensable activities, shown to every
     * applicant, and portal users have no access to the object itself.
     */
    private static List<Object> activities() {
        List<Object> out = new List<Object>();
        for (Business_Activity__c a : [
            SELECT Name, Category__c, Description__c
            FROM Business_Activity__c
            WHERE Active__c = TRUE
            WITH SYSTEM_MODE
            ORDER BY Category__c, Name
            LIMIT 2000
        ]) {
            out.add(new Map<String, Object>{ 'name' => a.Name, 'category' => a.Category__c, 'desc' => a.Description__c == null ? '' : a.Description__c });
        }
        return out;
    }

    /* ------------------------------------------------------------------ helpers */

    /** A condition as the portal holds it: one object. Stored conditions may be a list of objects (all must hold). */
    @TestVisible
    private static Map<String, Object> whenOf(String raw) {
        Object v = parse(raw);
        if (v == null) {
            return null;
        }
        Map<String, Object> out = new Map<String, Object>();
        for (Object c : v instanceof List<Object> ? (List<Object>) v : new List<Object>{ v }) {
            if (c instanceof Map<String, Object>) {
                out.putAll((Map<String, Object>) c);
            }
        }
        return out.isEmpty() ? null : out;
    }

    private static Object parse(String raw) {
        return String.isBlank(raw) ? null : JSON.deserializeUntyped(raw);
    }

    private static void put(Map<String, Object> m, String key, Object v) {
        if (v != null && !(v instanceof String && String.isBlank((String) v))) {
            m.put(key, v);
        }
    }

    private static Object num(Decimal d) {
        if (d == null) {
            return null;
        }
        return d.setScale(0, System.RoundingMode.DOWN) == d ? (Object) d.longValue() : (Object) d;
    }

    @TestVisible
    private static List<String> lines(String raw) {
        List<String> out = new List<String>();
        if (String.isBlank(raw)) {
            return out;
        }
        for (String l : raw.split('\\r?\\n')) {
            if (String.isNotBlank(l)) {
                out.add(l.trim());
            }
        }
        return out;
    }

    private static List<String> csv(String raw) {
        List<String> out = new List<String>();
        if (String.isBlank(raw)) {
            return out;
        }
        for (String p : raw.split(',')) {
            if (String.isNotBlank(p)) {
                out.add(p.trim());
            }
        }
        return out;
    }

    private static Set<String> tags(Onb_Option__mdt o) {
        return new Set<String>(csv(o.Tags__c == null ? null : o.Tags__c.toLowerCase()));
    }

    private static List<String> values(List<Onb_Option__mdt> opts) {
        List<String> out = new List<String>();
        for (Onb_Option__mdt o : opts) {
            out.add(o.Value__c);
        }
        return out;
    }
}

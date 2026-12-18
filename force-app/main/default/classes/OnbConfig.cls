/**
 * Reads the onboarding rules (custom metadata generated from onbServiceConfig) once per transaction.
 * SOQL is used rather than getAll(), because getAll() returns only the first 255 characters of long text fields.
 */
public inherited sharing class OnbConfig {
    private static List<Onb_Driver__mdt> driverCache;
    private static List<Onb_Step__mdt> stepCache;
    private static List<Onb_Field_Rule__mdt> fieldCache;
    private static List<Onb_Document_Rule__mdt> documentCache;
    private static List<Onb_Fee__mdt> feeCache;
    private static Map<String, Onb_Entity_Type__mdt> entityCache;
    private static List<Onb_Field_Rule__mdt> allFieldCache;
    private static List<Onb_Section__mdt> sectionCache;
    private static List<Onb_Stage__mdt> stageCache;
    private static Map<String, List<Onb_Option__mdt>> optionCache;
    private static Onb_Service__mdt serviceCache;

    /** Form__c of the fields of form steps; officer, ubo and payment fields belong to their record forms. */
    public static final String FORM_STEP = 'step';

    public static List<Onb_Driver__mdt> drivers() {
        if (driverCache == null) {
            driverCache = [
                SELECT DeveloperName, Driver_Key__c, Title__c, Help__c, Order__c, When_Json__c
                FROM Onb_Driver__mdt
                ORDER BY Order__c
            ];
        }
        return driverCache;
    }

    public static List<Onb_Step__mdt> steps() {
        if (stepCache == null) {
            stepCache = [
                SELECT DeveloperName, Step_Key__c, Title__c, Description__c, Step_Type__c, Stage__c, Order__c, When_Json__c, Intro__c,
                    Assumed__c, Group_Key__c, Group_Title__c, Group_Desc__c, Title_By_Json__c, Guideline_Key__c
                FROM Onb_Step__mdt
                ORDER BY Order__c
            ];
        }
        return stepCache;
    }

    public static Map<String, Onb_Step__mdt> stepsByKey() {
        Map<String, Onb_Step__mdt> out = new Map<String, Onb_Step__mdt>();
        for (Onb_Step__mdt s : steps()) {
            out.put(s.Step_Key__c, s);
        }
        return out;
    }

    /** Fields of form steps (what the applicant and the agent answer). */
    public static List<Onb_Field_Rule__mdt> fieldRules() {
        if (fieldCache == null) {
            fieldCache = new List<Onb_Field_Rule__mdt>();
            for (Onb_Field_Rule__mdt f : allFieldRules()) {
                if (String.isBlank(f.Form__c) || f.Form__c == FORM_STEP) {
                    fieldCache.add(f);
                }
            }
        }
        return fieldCache;
    }

    /** Every field of every form: form steps, the officer and beneficial-owner record forms, and the payment choice. */
    public static List<Onb_Field_Rule__mdt> allFieldRules() {
        if (allFieldCache == null) {
            allFieldCache = [
                SELECT
                    DeveloperName,
                    Step_Key__c,
                    Section_Key__c,
                    Field_Name__c,
                    Label__c,
                    Field_Type__c,
                    Required__c,
                    Read_Only__c,
                    Agent_Editable__c,
                    Order__c,
                    When_Json__c,
                    Show_If_Json__c,
                    Form__c,
                    Placeholder__c,
                    Help__c,
                    Span__c,
                    Max_Length__c,
                    Min_Length__c,
                    Min_Value__c,
                    Max_Value__c,
                    Max_Today__c,
                    Default_Value__c,
                    Validation_Rule__c,
                    Text_Direction__c,
                    Name_Check_Ar__c,
                    Name_Check_Label__c,
                    Translit_Of__c,
                    Derived__c,
                    Dial_Field__c,
                    Options_List__c,
                    Options_By_Field__c,
                    Placeholder_By__c,
                    Checkbox_Text__c,
                    Own_When_Json__c
                FROM Onb_Field_Rule__mdt
                ORDER BY Order__c
            ];
        }
        return allFieldCache;
    }

    public static Map<String, List<Onb_Field_Rule__mdt>> fieldRulesByStep() {
        Map<String, List<Onb_Field_Rule__mdt>> out = new Map<String, List<Onb_Field_Rule__mdt>>();
        for (Onb_Field_Rule__mdt f : fieldRules()) {
            if (!out.containsKey(f.Step_Key__c)) {
                out.put(f.Step_Key__c, new List<Onb_Field_Rule__mdt>());
            }
            out.get(f.Step_Key__c).add(f);
        }
        return out;
    }

    public static Map<String, Onb_Field_Rule__mdt> fieldRulesByName() {
        Map<String, Onb_Field_Rule__mdt> out = new Map<String, Onb_Field_Rule__mdt>();
        for (Onb_Field_Rule__mdt f : fieldRules()) {
            out.put(f.Field_Name__c, f);
        }
        return out;
    }

    public static List<Onb_Document_Rule__mdt> documentRules() {
        if (documentCache == null) {
            documentCache = [
                SELECT DeveloperName, Step_Key__c, Requirement_Key__c, Label__c, Description__c, Required__c, Stage__c, Order__c, When_Json__c,
                    Accept__c, Max_Size_Mb__c, Own_When_Json__c
                FROM Onb_Document_Rule__mdt
                ORDER BY Order__c
            ];
        }
        return documentCache;
    }

    public static List<Onb_Fee__mdt> fees() {
        if (feeCache == null) {
            feeCache = [
                SELECT DeveloperName, Fee_Key__c, Label__c, Amount__c, Currency_Code__c, Entity_Type__c, Waived_Years__c, Included_Count__c, Payable_Now__c
                FROM Onb_Fee__mdt
                ORDER BY DeveloperName
            ];
        }
        return feeCache;
    }

    /** Entity type by its code (fzllc, branch-uae, branch-foreign); null when unknown or blank. */
    public static Onb_Entity_Type__mdt entityType(String code) {
        if (entityCache == null) {
            entityCache = new Map<String, Onb_Entity_Type__mdt>();
            for (Onb_Entity_Type__mdt e : [
                SELECT DeveloperName, Code__c, Legal_Form__c, Description__c, Requires_Name_Approval__c, Has_Share_Capital__c, Role_Rules_Json__c
                FROM Onb_Entity_Type__mdt
            ]) {
                entityCache.put(e.Code__c, e);
            }
        }
        return code == null ? null : entityCache.get(code);
    }

    /** Every configured entity type code, for messages that list the valid choices. */
    public static List<String> entityTypeCodes() {
        entityType(null); // fills the cache
        List<String> codes = new List<String>(entityCache.keySet());
        codes.sort();
        return codes;
    }

    /** Options of a list (Onb_Option__mdt.List_Key__c) in order; empty when the list is unknown. */
    public static List<Onb_Option__mdt> options(String listKey) {
        if (optionCache == null) {
            optionCache = new Map<String, List<Onb_Option__mdt>>();
            for (Onb_Option__mdt o : [
                SELECT DeveloperName, List_Key__c, Value__c, Label__c, Description__c, Icon__c, Order__c, Parent_Value__c, Tags__c, Adds__c
                FROM Onb_Option__mdt
                ORDER BY List_Key__c, Order__c
            ]) {
                if (!optionCache.containsKey(o.List_Key__c)) {
                    optionCache.put(o.List_Key__c, new List<Onb_Option__mdt>());
                }
                optionCache.get(o.List_Key__c).add(o);
            }
        }
        List<Onb_Option__mdt> found = listKey == null ? null : optionCache.get(listKey);
        return found == null ? new List<Onb_Option__mdt>() : found;
    }

    /** The list key of a set-up question's options. */
    public static String driverList(String driverKey) {
        return 'driver.' + driverKey;
    }

    /** An option's label: its own, else its value. */
    public static String optionLabel(Onb_Option__mdt o) {
        return String.isBlank(o.Label__c) ? o.Value__c : o.Label__c;
    }

    /**
     * The option value for an answer given as a value or a label (case-insensitive); null when it matches neither.
     */
    public static String optionValue(List<Onb_Option__mdt> opts, String given) {
        if (String.isBlank(given)) {
            return null;
        }
        String g = given.trim();
        for (Onb_Option__mdt o : opts) {
            if (o.Value__c.equalsIgnoreCase(g) || optionLabel(o).equalsIgnoreCase(g)) {
                return o.Value__c;
            }
        }
        return null;
    }

    /** Sub-sections of the form steps, by step and order. */
    public static List<Onb_Section__mdt> sections() {
        if (sectionCache == null) {
            sectionCache = [
                SELECT DeveloperName, Step_Key__c, Section_Key__c, Title__c, Description__c, Order__c, When_Json__c, Alert_Kind__c, Alert_Text__c,
                    Alert_Link_Label__c, Alert_Link_Act__c
                FROM Onb_Section__mdt
                ORDER BY Step_Key__c, Order__c
            ];
        }
        return sectionCache;
    }

    public static List<Onb_Stage__mdt> stages() {
        if (stageCache == null) {
            stageCache = [
                SELECT DeveloperName, Stage_Number__c, Short_Label__c, Title__c, Description__c, Description_Ar__c
                FROM Onb_Stage__mdt
                ORDER BY Stage_Number__c
            ];
        }
        return stageCache;
    }

    /** The service record (one per org for now); null when none is deployed. */
    public static Onb_Service__mdt service() {
        if (serviceCache == null) {
            List<Onb_Service__mdt> found = [
                SELECT DeveloperName, Service_Key__c, Code__c, Service_Name__c, Application_Type__c, Category__c, Icon__c, Description__c,
                    Description_Ar__c, Processing_Time__c, Fee_Label__c, Instructions__c, Instructions_Ar__c, Before_You_Start__c,
                    Submission_Requirements__c, After_Submit__c, After_Submit_Ar__c, Number_Pad__c, Number_Separator__c, Doc_Accept__c,
                    Doc_Max_Size_Mb__c, Currency_Code__c, Vat_Rate__c, Pricing_Note__c, Name_Authority__c, Name_Reservation_Days__c,
                    Notary_Code__c, Notary_Name__c, Notary_Processing_Time__c, Notary_Description__c, Notary_Active_Statuses__c,
                    Notary_Slot_Count__c, Notary_Slot_Venue__c, Notary_Slot_Duration__c, Notary_Slot_Note__c
                FROM Onb_Service__mdt
                ORDER BY DeveloperName
                LIMIT 1
            ];
            serviceCache = found.isEmpty() ? null : found[0];
        }
        return serviceCache;
    }

    /** Every entity type, by code. */
    public static Map<String, Onb_Entity_Type__mdt> entityTypes() {
        entityType(null); // fills the cache
        return entityCache;
    }
}

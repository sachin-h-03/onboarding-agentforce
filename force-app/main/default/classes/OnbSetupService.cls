/**
 * Deterministic setup advice: from the driving-question answers, works out which questions are still open and what
 * the application will need (legal form, officer roles, steps, documents, fees). Used by the Setup Advisor subagent
 * before a draft exists, and to validate the answers when a draft is created.
 */
public with sharing class OnbSetupService {
    public class DriverQuestion {
        public String key;
        public String title;
        public String help;
        public List<Object> options;
    }

    public class Recommendation {
        public Boolean complete = false;
        public Map<String, String> answers = new Map<String, String>();
        public List<DriverQuestion> missingQuestions = new List<DriverQuestion>();
        public List<String> invalidAnswers = new List<String>();
        public String entityType;
        public String legalForm;
        public Boolean nameApprovalRequired = false;
        public Boolean hasShareCapital = false;
        public List<String> requiredRoles = new List<String>();
        public List<String> steps = new List<String>();
        public List<String> documentsRequestedLater = new List<String>();
        public List<String> documentsThatMayApply = new List<String>();
        public OnbFeeService.Estimate fees;
    }

    /** answers: driver key → answer. An answer may be the code (fzllc) or the option label; both are accepted. */
    public static Recommendation evaluate(Map<String, String> answers) {
        Map<String, String> raw = answers == null ? new Map<String, String>() : answers;
        Recommendation rec = new Recommendation();
        Map<String, Object> ctx = new Map<String, Object>();

        for (Onb_Driver__mdt d : OnbConfig.drivers()) {
            if (!OnbRules.matches(d.When_Json__c, ctx)) {
                continue; // not applicable (or depends on an answer still missing)
            }
            List<Onb_Option__mdt> opts = OnbConfig.options(OnbConfig.driverList(d.Driver_Key__c));
            List<Object> options = optionMaps(opts);
            String given = raw.get(d.Driver_Key__c);
            String code = OnbConfig.optionValue(opts, given);
            if (String.isBlank(given)) {
                rec.missingQuestions.add(question(d, options));
            } else if (code == null) {
                rec.invalidAnswers.add(d.Title__c + ': "' + given + '" is not one of the options.');
                rec.missingQuestions.add(question(d, options));
            } else {
                ctx.put(d.Driver_Key__c, code);
                rec.answers.put(d.Driver_Key__c, code);
            }
        }
        rec.complete = rec.missingQuestions.isEmpty();

        Onb_Entity_Type__mdt et = OnbConfig.entityType(rec.answers.get('entity'));
        if (et != null) {
            rec.entityType = et.Code__c;
            rec.legalForm = et.Legal_Form__c;
            rec.nameApprovalRequired = et.Requires_Name_Approval__c;
            rec.hasShareCapital = et.Has_Share_Capital__c;
            for (Object r : roleRules(et)) {
                rec.requiredRoles.add(String.valueOf(((List<Object>) r)[2]));
            }
            rec.fees = OnbFeeService.estimate(et.Code__c, 0);
        }
        if (!rec.complete) {
            return rec;
        }
        for (Onb_Step__mdt st : OnbConfig.steps()) {
            if ((st.Stage__c == null || st.Stage__c == 1) && OnbRules.matches(st.When_Json__c, ctx)) {
                rec.steps.add(st.Title__c);
            }
        }
        for (Onb_Document_Rule__mdt doc : OnbConfig.documentRules()) {
            if (!doc.Required__c) {
                continue;
            }
            OnbRules.Outcome o = OnbRules.evaluate(doc.When_Json__c, ctx);
            if (o == OnbRules.Outcome.YES) {
                rec.documentsRequestedLater.add(doc.Label__c);
            } else if (o == OnbRules.Outcome.UNKNOWN) {
                rec.documentsThatMayApply.add(doc.Label__c);
            }
        }
        return rec;
    }

    public static List<Object> roleRules(Onb_Entity_Type__mdt et) {
        return et == null || String.isBlank(et.Role_Rules_Json__c)
            ? new List<Object>()
            : (List<Object>) JSON.deserializeUntyped(et.Role_Rules_Json__c);
    }

    private static DriverQuestion question(Onb_Driver__mdt d, List<Object> options) {
        DriverQuestion q = new DriverQuestion();
        q.key = d.Driver_Key__c;
        q.title = d.Title__c;
        q.help = d.Help__c;
        q.options = options;
        return q;
    }

    /** The options as the agent shows them: value, label and description. */
    private static List<Object> optionMaps(List<Onb_Option__mdt> opts) {
        List<Object> out = new List<Object>();
        for (Onb_Option__mdt o : opts) {
            out.add(new Map<String, Object>{ 'v' => o.Value__c, 'label' => OnbConfig.optionLabel(o), 'desc' => o.Description__c == null ? '' : o.Description__c });
        }
        return out;
    }
}

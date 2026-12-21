/**
 * Works out, by rule, everything that still blocks submission of an application (Stage 1), step by step in journey
 * order. The agent explains and prioritises these gaps; it never computes them.
 *
 * Sources: form answers in Application_Data__c (field rules), officers, shareholders and beneficial owners in
 * Entity_Party__c, activities in Licensed_Activity__c. Names are approved with Stage 1, so they are not a gap here.
 * Not yet covered: generated and notarised documents (Document Generation), which the POC still simulates.
 */
public with sharing class OnbReadinessService {
    public class Gap {
        public String stepKey;
        public String stepTitle;
        public String code;
        public String message;
        public String fieldName;
        public Boolean actionable = true;
    }

    public class Result {
        public Id requestId;
        public Integer percent = 0;
        public Integer applicableSteps = 0;
        public Integer completeSteps = 0;
        public Boolean readyToSubmit = false;
        public String nextStepKey;
        public String nextStepTitle;
        public List<Gap> gaps = new List<Gap>();
    }

    public static Map<Id, Result> evaluate(List<Service_Request__c> requests) {
        Map<Id, Result> out = new Map<Id, Result>();
        for (Service_Request__c r : requests) {
            out.put(r.Id, evaluateOne(r));
        }
        return out;
    }

    private static Result evaluateOne(Service_Request__c r) {
        Map<String, Object> ctx = OnbData.context(r);
        Onb_Entity_Type__mdt et = OnbConfig.entityType(r.Entity_Type__c);
        Result res = new Result();
        res.requestId = r.Id;
        for (Onb_Step__mdt st : OnbConfig.steps()) {
            if ((st.Stage__c != null && st.Stage__c != 1) || !OnbRules.matches(st.When_Json__c, ctx)) {
                continue;
            }
            List<Gap> gaps = stepGaps(st, r, ctx, et);
            res.applicableSteps++;
            if (gaps.isEmpty()) {
                res.completeSteps++;
            } else {
                res.gaps.addAll(gaps);
                if (res.nextStepKey == null) {
                    res.nextStepKey = st.Step_Key__c;
                    res.nextStepTitle = st.Title__c;
                }
            }
        }
        res.percent = res.applicableSteps == 0 ? 0 : (100 * res.completeSteps) / res.applicableSteps;
        res.readyToSubmit = res.applicableSteps > 0 && res.gaps.isEmpty();
        return res;
    }

    private static List<Gap> stepGaps(Onb_Step__mdt st, Service_Request__c r, Map<String, Object> ctx, Onb_Entity_Type__mdt et) {
        List<Gap> gaps = new List<Gap>();
        switch on st.Step_Type__c {
            when 'drivers' {
                for (Onb_Driver__mdt d : OnbConfig.drivers()) {
                    if (OnbRules.matches(d.When_Json__c, ctx) && OnbRules.isBlank(ctx.get(d.Driver_Key__c))) {
                        gaps.add(gap(st, 'DRIVER_MISSING', 'Answer: ' + d.Title__c, d.Driver_Key__c));
                    }
                }
            }
            when 'form' {
                formGaps(st, r, ctx, gaps);
            }
            when 'officers' {
                roleGaps(st, r, et, gaps);
            }
            when 'share-capital' {
                shareGaps(st, r, ctx, gaps);
            }
            when 'ubo' {
                if (partiesWithRole(r, 'Beneficial Owner').isEmpty()) {
                    gaps.add(gap(st, 'UBO_MISSING', 'Identify at least one beneficial owner.', null));
                }
                if (!OnbRules.isTrue(ctx.get('uboConfirmed'))) {
                    gaps.add(gap(st, 'UBO_DECLARATION', 'Confirm the beneficial ownership declaration.', 'uboConfirmed'));
                }
            }
            when 'review' {
                if (!OnbRules.isTrue(ctx.get('termsAccepted'))) {
                    gaps.add(gap(st, 'TERMS', 'Read and accept the Terms and Conditions.', 'termsAccepted'));
                }
                if (!OnbRules.isTrue(ctx.get('declaration'))) {
                    gaps.add(gap(st, 'DECLARATION', 'Confirm the declaration.', 'declaration'));
                }
            }
            when 'payment' {
                if (OnbRules.isBlank(ctx.get('paymentMethod'))) {
                    gaps.add(gap(st, 'PAYMENT_METHOD', 'Choose how you will pay.', 'paymentMethod'));
                }
            }
        }
        return gaps;
    }

    private static void formGaps(Onb_Step__mdt st, Service_Request__c r, Map<String, Object> ctx, List<Gap> gaps) {
        List<Onb_Field_Rule__mdt> rules = OnbConfig.fieldRulesByStep().get(st.Step_Key__c);
        if (rules == null) {
            return;
        }
        for (Onb_Field_Rule__mdt f : rules) {
            if (!f.Required__c || f.Read_Only__c || !OnbRules.matches(f.When_Json__c, ctx) || !OnbRules.shown(f.Show_If_Json__c, ctx)) {
                continue;
            }
            if (f.Field_Type__c == 'activities') {
                activityGaps(st, r, gaps);
            } else if (OnbRules.isBlank(ctx.get(f.Field_Name__c))) {
                gaps.add(gap(st, 'FIELD_MISSING', f.Label__c + ' is missing.', f.Field_Name__c));
            }
        }
    }

    private static void activityGaps(Onb_Step__mdt st, Service_Request__c r, List<Gap> gaps) {
        List<Licensed_Activity__c> acts = r.Licensed_Activities__r;
        if (acts == null || acts.isEmpty()) {
            gaps.add(gap(st, 'ACTIVITY_MISSING', 'Add at least one business activity.', 'activities'));
            return;
        }
        Integer mains = 0;
        for (Licensed_Activity__c a : acts) {
            if (a.Main__c) {
                mains++;
            }
        }
        if (mains != 1) {
            gaps.add(gap(st, 'MAIN_ACTIVITY', 'Choose exactly one main activity.', 'mainActivity'));
        }
    }

    private static void roleGaps(Onb_Step__mdt st, Service_Request__c r, Onb_Entity_Type__mdt et, List<Gap> gaps) {
        for (Object o : OnbSetupService.roleRules(et)) {
            List<Object> rule = (List<Object>) o;
            String role = String.valueOf(rule[0]);
            Integer min = Integer.valueOf(rule[1]);
            Integer have = partiesWithRole(r, role).size();
            if (have < min) {
                gaps.add(gap(st, 'ROLE_MISSING', String.valueOf(rule[2]) + ': ' + have + ' of ' + min + ' appointed.', role));
            }
        }
    }

    private static void shareGaps(Onb_Step__mdt st, Service_Request__c r, Map<String, Object> ctx, List<Gap> gaps) {
        List<Entity_Party__c> holders = partiesWithRole(r, 'Shareholder');
        if (holders.isEmpty()) {
            gaps.add(gap(st, 'SHAREHOLDER_MISSING', 'Add at least one shareholder.', null));
            return;
        }
        Integer people = 0;
        Integer companies = 0;
        Decimal total = 0;
        for (Entity_Party__c p : holders) {
            if (p.Party_Type__c == 'Individual') {
                people++;
            } else if (p.Party_Type__c == 'Corporate') {
                companies++;
            }
            total += p.Share_Percent__c == null ? 0 : p.Share_Percent__c;
        }
        for (String problem : OnbShareholderRule.problems(ctx, people, companies)) {
            gaps.add(gap(st, 'SHAREHOLDER_TYPE', problem, null));
        }
        if (total != 100) {
            gaps.add(gap(st, 'SHARES_TOTAL', 'Shareholdings add up to ' + total.stripTrailingZeros().toPlainString() + '%; they must total 100%.', null));
        }
    }

    private static List<Entity_Party__c> partiesWithRole(Service_Request__c r, String role) {
        List<Entity_Party__c> out = new List<Entity_Party__c>();
        for (Entity_Party__c p : r.Parties__r == null ? new List<Entity_Party__c>() : r.Parties__r) {
            if (p.Roles__c != null && new Set<String>(p.Roles__c.split(';')).contains(role)) {
                out.add(p);
            }
        }
        return out;
    }

    private static Gap gap(Onb_Step__mdt st, String code, String message, String fieldName) {
        Gap g = new Gap();
        g.stepKey = st.Step_Key__c;
        g.stepTitle = st.Title__c;
        g.code = code;
        g.message = message;
        g.fieldName = fieldName;
        return g;
    }
}

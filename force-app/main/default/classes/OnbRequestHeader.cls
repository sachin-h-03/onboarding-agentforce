/**
 * Keeps the header fields of a Service Request in step with the application, for the record page highlights panel
 * (compact layout Review_Highlights) and list views:
 *  - Company_Name__c: the name the portal shows (c/onbEngine companyName()): the approved English name once the name
 *    is approved; else, for an entity that needs no name approval, the branch name; else the first proposed name.
 *  - Service_Name__c: Onb_Service__mdt.Service_Name__c of Service_Code__c.
 * Runs before insert and before update, so every writer (portal, agent actions, officer decisions) is covered.
 */
public with sharing class OnbRequestHeader {
    public static void derive(List<Service_Request__c> rows) {
        Onb_Service__mdt svc = OnbConfig.service();
        for (Service_Request__c r : rows) {
            r.Company_Name__c = companyName(r);
            r.Service_Name__c = svc != null && svc.Code__c == r.Service_Code__c ? svc.Service_Name__c : null;
        }
    }

    @TestVisible
    private static String companyName(Service_Request__c r) {
        Map<String, Object> data = asMap(r.Application_Data__c);
        Onb_Entity_Type__mdt et = OnbConfig.entityType(r.Entity_Type__c);
        Boolean needsApproval = et != null && et.Requires_Name_Approval__c;
        String name;
        if (!needsApproval && String.isNotBlank(OnbRules.text(data.get('branchName')))) {
            name = OnbRules.text(data.get('branchName'));
        } else {
            name = r.Name_Approval_Status__c == 'Approved' ? approvedName(r.Portal_State__c) : null;
            if (String.isBlank(name)) {
                name = OnbRules.text(data.get('name1En'));
            }
        }
        return String.isBlank(name) ? null : name.trim().left(255);
    }

    /** Portal_State__c app.nameApproval.approved.en, or null. */
    private static String approvedName(String stateJson) {
        Map<String, Object> app = asMap(asMap(stateJson).get('app'));
        Map<String, Object> na = asMap(app.get('nameApproval'));
        return OnbRules.text(asMap(na.get('approved')).get('en'));
    }

    private static Map<String, Object> asMap(Object v) {
        if (v instanceof Map<String, Object>) {
            return (Map<String, Object>) v;
        }
        if (v instanceof String && String.isNotBlank((String) v)) {
            try {
                Object parsed = JSON.deserializeUntyped((String) v);
                return parsed instanceof Map<String, Object> ? (Map<String, Object>) parsed : new Map<String, Object>();
            } catch (JSONException e) {
                return new Map<String, Object>();
            }
        }
        return new Map<String, Object>();
    }
}

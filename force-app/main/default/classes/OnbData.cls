/** The form answers of an application (Application_Data__c JSON) and the rule context built from them. */
public inherited sharing class OnbData {
    public static Map<String, Object> read(String json) {
        if (String.isBlank(json)) {
            return new Map<String, Object>();
        }
        Object parsed;
        try {
            parsed = System.JSON.deserializeUntyped(json);
        } catch (System.JSONException e) {
            throw new OnbException('The application data could not be read. Ask the Authority to check this application.');
        }
        if (!(parsed instanceof Map<String, Object>)) {
            throw new OnbException('The application data could not be read. Ask the Authority to check this application.');
        }
        return (Map<String, Object>) parsed;
    }

    /** Form answers plus the driving-question answers. Record fields win over values in the JSON. */
    public static Map<String, Object> context(Service_Request__c r) {
        Map<String, Object> ctx = read(r.Application_Data__c);
        put(ctx, 'entity', r.Entity_Type__c);
        put(ctx, 'holders', r.Holders__c);
        put(ctx, 'facility', r.Facility__c);
        put(ctx, 'regulated', r.Regulated__c);
        return ctx;
    }

    private static void put(Map<String, Object> ctx, String key, String value) {
        if (value != null) {
            ctx.put(key, value);
        }
    }
}

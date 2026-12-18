/** Helpers shared by the agent actions: safe input parsing and the common result shape. */
public with sharing class OnbActionSupport {
    /** An Id from agent input, or null when the text is not a valid Id. */
    public static Id toId(String value) {
        if (String.isBlank(value)) {
            return null;
        }
        try {
            return Id.valueOf(value.trim());
        } catch (StringException e) {
            return null;
        }
    }

    /** The verified contact: a portal user's own contact, otherwise the session-supplied id. Throws OnbException. */
    public static Id contact(String requested) {
        return OnbAccess.resolveContactId(toId(requested));
    }

    /**
     * The verified contact, falling back to the contact of the messaging session (sessionId = the agent's RoutableId)
     * when the session gave no contact id. A failure is written to the audit log, so a chat that cannot act for the
     * applicant is visible instead of silent. Throws OnbException.
     */
    public static Id contact(String requested, String sessionId, String action) {
        try {
            return OnbAccess.resolveContactId(toId(requested), sessionId);
        } catch (OnbException e) {
            OnbAuditService.save(
                new List<Agent_Action_Audit__c>{
                    OnbAuditService.entry(action, null, null, sessionId, 'Rejected',
                        e.getMessage() + ' (contactId: ' + (String.isBlank(requested) ? 'empty' : 'given') + ', sessionId: ' + (String.isBlank(sessionId) ? 'empty' : sessionId) + ')')
                }
            );
            throw e;
        }
    }

    /** A JSON object from agent input; an empty map for blank input. Throws OnbException when it is not an object. */
    public static Map<String, Object> objectMap(String jsonText) {
        if (String.isBlank(jsonText)) {
            return new Map<String, Object>();
        }
        try {
            Object parsed = JSON.deserializeUntyped(jsonText);
            if (parsed instanceof Map<String, Object>) {
                return (Map<String, Object>) parsed;
            }
        } catch (JSONException e) {
            // fall through
        }
        throw new OnbException('The input must be a JSON object, for example {"name1En": "Falcon Trading"}.');
    }

    public static Map<String, String> stringMap(String jsonText) {
        Map<String, String> out = new Map<String, String>();
        Map<String, Object> raw = objectMap(jsonText);
        for (String k : raw.keySet()) {
            out.put(k, raw.get(k) == null ? null : String.valueOf(raw.get(k)));
        }
        return out;
    }

    public static String toJson(Object value) {
        return value == null ? null : JSON.serialize(value, true);
    }
}

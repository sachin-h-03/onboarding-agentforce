/**
 * Write-once audit of changes made through agent actions. Inserted in system mode so that the log is written even
 * though the agent user has no edit rights on it; no permission set grants edit or delete on Agent_Action_Audit__c.
 */
public without sharing class OnbAuditService {
    private static final Integer MAX = 131072;

    public static Agent_Action_Audit__c entry(String action, Id requestId, Id contactId, String sessionId, String outcome, String message) {
        return new Agent_Action_Audit__c(
            Action__c = action,
            Service_Request__c = requestId,
            Record_Id__c = requestId,
            Actor_Contact__c = contactId,
            Session_Id__c = sessionId == null ? null : sessionId.left(80),
            Channel__c = OnbAccess.currentUserContactId() != null ? 'Portal' : 'Agent',
            Outcome__c = outcome,
            Message__c = message == null ? null : message.left(255)
        );
    }

    public static Agent_Action_Audit__c withChange(Agent_Action_Audit__c row, Object before, Object after) {
        row.Before__c = before == null ? null : JSON.serialize(before).left(MAX);
        row.After__c = after == null ? null : JSON.serialize(after).left(MAX);
        return row;
    }

    public static void save(List<Agent_Action_Audit__c> rows) {
        if (!rows.isEmpty()) {
            Database.insert(rows, AccessLevel.SYSTEM_MODE);
        }
    }
}

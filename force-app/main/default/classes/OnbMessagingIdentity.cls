/**
 * Links verified Enhanced Chat end users to their Contact.
 *
 * For signed-in Experience Cloud users, Salesforce sets MessagingEndUser.AuthenticatedEndUserId to the portal user
 * but leaves ContactId empty. The Entity Concierge agent reads the applicant from MessagingEndUser.ContactId, so this
 * fills it (and AccountId) from the verified portal user. It trusts only AuthenticatedEndUserId, which Salesforce sets
 * from the verified session, never anything the visitor types.
 */
public without sharing class OnbMessagingIdentity {
    public static void linkContacts(List<MessagingEndUser> rows) {
        Set<Id> userIds = new Set<Id>();
        for (MessagingEndUser m : rows) {
            if (m.AuthenticatedEndUserId != null && m.ContactId == null) {
                userIds.add(m.AuthenticatedEndUserId);
            }
        }
        if (userIds.isEmpty()) {
            return;
        }
        Map<Id, User> users = new Map<Id, User>(
            [SELECT Id, ContactId, Contact.AccountId FROM User WHERE Id IN :userIds AND ContactId != NULL]
        );
        for (MessagingEndUser m : rows) {
            User u = m.AuthenticatedEndUserId == null ? null : users.get(m.AuthenticatedEndUserId);
            if (u != null && m.ContactId == null) {
                m.ContactId = u.ContactId;
                if (m.AccountId == null) {
                    m.AccountId = u.Contact.AccountId;
                }
            }
        }
    }
}

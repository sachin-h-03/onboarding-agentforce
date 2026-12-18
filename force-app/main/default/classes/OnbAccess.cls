/**
 * Identity and record-access gate for every onboarding action.
 *
 * Who the caller acts for:
 *  - A portal (Experience Cloud) user always acts for their own contact; any contact id passed in is ignored.
 *  - An internal caller, such as the Agentforce agent user, acts for the contact id passed in. That id must come
 *    from the verified session context (set by the AI Mode Apex proxy or messaging verification), never from the
 *    conversation. The agent configuration enforces that; this class cannot tell where the id came from.
 *
 * What the caller may touch:
 *  - An application where the contact is the applicant, or holds an Entity_Party__c role with Portal_Access__c.
 *
 * Runs without sharing on purpose: the agent user owns no applicant records, so record access is decided here,
 * explicitly, instead of by the sharing model. Field-level security is still enforced by the callers
 * (Security.stripInaccessible).
 */
public without sharing class OnbAccess {
    public static final String NOT_FOUND = 'No application was found that you can access.';

    @TestVisible
    private static Id portalContactOverride;
    private static Boolean userResolved = false;
    private static Id userContactId;

    public static Id resolveContactId(Id requested) {
        Id own = currentUserContactId();
        if (own != null) {
            return own;
        }
        if (requested == null || requested.getSobjectType() != Contact.SObjectType) {
            throw new OnbException('No verified applicant is set for this conversation.');
        }
        return requested;
    }

    /**
     * As resolveContactId(requested), with a fallback for the agent: when the session gives no contact id, the contact
     * of the messaging session itself (MessagingSession -> end user's contact). The session id comes from the agent's
     * linked RoutableId variable, set by the platform, never from the conversation; only a MessagingSession id is used.
     */
    public static Id resolveContactId(Id requested, String sessionId) {
        if (currentUserContactId() != null || (requested != null && requested.getSobjectType() == Contact.SObjectType)) {
            return resolveContactId(requested);
        }
        Id sessionContact = sessionContactId(sessionId);
        return resolveContactId(sessionContact != null ? sessionContact : requested);
    }

    /** The verified contact of a messaging session, or null. */
    @TestVisible
    private static Id sessionContactId(String sessionId) {
        Id sid;
        try {
            sid = String.isBlank(sessionId) ? null : Id.valueOf(sessionId.trim());
        } catch (StringException e) {
            return null;
        }
        if (sid == null || sid.getSobjectType() != MessagingSession.SObjectType) {
            return null;
        }
        for (MessagingSession s : [
            SELECT EndUserContactId, MessagingEndUser.ContactId
            FROM MessagingSession
            WHERE Id = :sid
            LIMIT 1
        ]) {
            return s.MessagingEndUser?.ContactId != null ? s.MessagingEndUser.ContactId : s.EndUserContactId;
        }
        return null;
    }

    /**
     * True when the running user is a signed-in portal applicant. In the portal chat, Agentforce runs the agent actions
     * as that user, who has no object permissions on the application objects (the portal itself reads and writes them in
     * system mode through OnbPortalController). For them the actions use the same model: identity is always their own
     * contact (resolveContactId ignores any id passed in) and record access is decided here, so the running user's
     * object and field permissions are not applied. The agent user keeps the permission checks.
     */
    public static Boolean actsAsPortalUser() {
        return currentUserContactId() != null;
    }

    /** When each application was last opened in the portal (Portal_Opened_At__c), for ids already approved here. */
    public static Map<Id, Datetime> openedAt(Set<Id> requestIds) {
        Map<Id, Datetime> out = new Map<Id, Datetime>();
        for (Service_Request__c r : [SELECT Id, Portal_Opened_At__c FROM Service_Request__c WHERE Id IN :requestIds]) {
            out.put(r.Id, r.Portal_Opened_At__c);
        }
        return out;
    }

    public static Id currentUserContactId() {
        if (Test.isRunningTest() && portalContactOverride != null) {
            return portalContactOverride;
        }
        if (!userResolved) {
            userContactId = [SELECT ContactId FROM User WHERE Id = :UserInfo.getUserId() LIMIT 1].ContactId;
            userResolved = true;
        }
        return userContactId;
    }

    public static String key(Id contactId, Id requestId) {
        return contactId + '|' + requestId;
    }

    /** Keys "contact|request" for every pair in the input where the contact may act on the request. */
    public static Set<String> accessiblePairs(Set<Id> contactIds, Set<Id> requestIds) {
        Set<String> ok = new Set<String>();
        contactIds.remove(null);
        requestIds.remove(null);
        if (contactIds.isEmpty() || requestIds.isEmpty()) {
            return ok;
        }
        for (Service_Request__c r : [
            SELECT Id, Applicant__c
            FROM Service_Request__c
            WHERE Id IN :requestIds AND Applicant__c IN :contactIds
        ]) {
            ok.add(key(r.Applicant__c, r.Id));
        }
        for (Entity_Party__c p : [
            SELECT Service_Request__c, Contact__c
            FROM Entity_Party__c
            WHERE Service_Request__c IN :requestIds AND Contact__c IN :contactIds AND Portal_Access__c = TRUE
        ]) {
            ok.add(key(p.Contact__c, p.Service_Request__c));
        }
        return ok;
    }

    /** Top-level applications (not linked requests) each contact may act on. */
    public static Map<Id, Set<Id>> applicationIdsByContact(Set<Id> contactIds) {
        Map<Id, Set<Id>> out = new Map<Id, Set<Id>>();
        contactIds.remove(null);
        for (Id c : contactIds) {
            out.put(c, new Set<Id>());
        }
        if (contactIds.isEmpty()) {
            return out;
        }
        for (Service_Request__c r : [
            SELECT Id, Applicant__c
            FROM Service_Request__c
            WHERE Applicant__c IN :contactIds AND Parent_Request__c = NULL
        ]) {
            out.get(r.Applicant__c).add(r.Id);
        }
        for (Entity_Party__c p : [
            SELECT Service_Request__c, Contact__c
            FROM Entity_Party__c
            WHERE Contact__c IN :contactIds AND Portal_Access__c = TRUE AND Service_Request__r.Parent_Request__c = NULL
        ]) {
            out.get(p.Contact__c).add(p.Service_Request__c);
        }
        return out;
    }

    /**
     * Each contact's newest top-level Draft without set-up answers (started in the portal), read without sharing: the
     * agent user does not own drafts the applicant created. Only drafts where the contact is the applicant.
     */
    public static Map<Id, Service_Request__c> unansweredDrafts(Set<Id> contactIds) {
        Map<Id, Service_Request__c> out = new Map<Id, Service_Request__c>();
        contactIds.remove(null);
        if (contactIds.isEmpty()) {
            return out;
        }
        for (Service_Request__c r : [
            SELECT Id, Name, Applicant__c, Account__c, Application_Data__c
            FROM Service_Request__c
            WHERE Applicant__c IN :contactIds AND Status__c = 'Draft' AND Parent_Request__c = NULL AND Entity_Type__c = NULL
            ORDER BY CreatedDate DESC
        ]) {
            if (!out.containsKey(r.Applicant__c)) {
                out.put(r.Applicant__c, r);
            }
        }
        return out;
    }

    /** Statuses that close an application: only then may the applicant start another one. */
    public static final Set<String> CLOSED = new Set<String>{ 'Cancelled' };

    /**
     * Each applicant's open application: their newest own application that is not closed (CLOSED). An applicant has
     * at most one at a time - a new application can be started only when this returns nothing for them.
     */
    public static Map<Id, Service_Request__c> openApplications(Set<Id> contactIds) {
        Map<Id, Service_Request__c> out = new Map<Id, Service_Request__c>();
        contactIds.remove(null);
        if (contactIds.isEmpty()) {
            return out;
        }
        for (Service_Request__c r : [
            SELECT Id, Name, Status__c, Applicant__c
            FROM Service_Request__c
            WHERE Applicant__c IN :contactIds AND Parent_Request__c = NULL AND Status__c NOT IN :CLOSED
            ORDER BY CreatedDate DESC
        ]) {
            if (!out.containsKey(r.Applicant__c)) {
                out.put(r.Applicant__c, r);
            }
        }
        return out;
    }

    /** What the applicant is told when they try to start a second application. */
    public static String oneAtATime(Service_Request__c open) {
        return 'You already have application ' + open.Name + ' (' + open.Status__c + '). Only one application can be open at a time - '
            + 'continue with ' + open.Name + '. A new one can be started only if it is cancelled.';
    }

    /** Contacts by id, read in system mode: the agent user cannot see applicant contacts through sharing. */
    public static Map<Id, Contact> contacts(Set<Id> contactIds) {
        contactIds.remove(null);
        if (contactIds.isEmpty()) {
            return new Map<Id, Contact>();
        }
        return new Map<Id, Contact>([SELECT Id, FirstName, LastName FROM Contact WHERE Id IN :contactIds]);
    }
}

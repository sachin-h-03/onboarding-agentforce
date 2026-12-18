/**
 * Reads applications for the onboarding services.
 *
 * Call only with ids that OnbAccess has already approved for the caller. Runs without sharing (record access is
 * decided by OnbAccess) and strips every field the running user cannot read, so field-level security still holds.
 * Reading a stripped field later raises an SObjectException, which fails closed.
 */
public without sharing class OnbApplicationSelector {
    public static List<Service_Request__c> byIds(Set<Id> ids) {
        if (ids == null || ids.isEmpty()) {
            return new List<Service_Request__c>();
        }
        List<Service_Request__c> rows = [
            SELECT
                Id,
                Name,
                Service_Code__c,
                Status__c,
                Stage__c,
                Entity_Type__c,
                Holders__c,
                Facility__c,
                Regulated__c,
                Account__c,
                Account__r.Name,
                Applicant__c,
                Application_Data__c,
                Name_Approval_Status__c,
                Readiness_Percent__c,
                Submitted_On__c,
                LastModifiedDate,
                (SELECT Id, Party_Name__c, Party_Type__c, Roles__c, Share_Percent__c, Contact__c FROM Parties__r),
                (SELECT Id, Main__c, Business_Activity__r.Name FROM Licensed_Activities__r),
                (SELECT Id, Rank__c, Name_En__c, Decision__c FROM Proposed_Names__r ORDER BY Rank__c),
                (
                    SELECT Id, Round_Type__c, Status__c, Team__c, Due_Date__c, Returned_On__c, Summary__c
                    FROM Review_Rounds__r
                    WHERE Status__c = 'open'
                    ORDER BY Returned_On__c DESC
                )
            FROM Service_Request__c
            WHERE Id IN :ids
            ORDER BY LastModifiedDate DESC
        ];
        return (List<Service_Request__c>) readable(rows);
    }

    /** Open review rounds with their items, newest first. */
    public static List<Review_Round__c> openRounds(Set<Id> requestIds) {
        if (requestIds == null || requestIds.isEmpty()) {
            return new List<Review_Round__c>();
        }
        List<Review_Round__c> rows = [
            SELECT
                Id,
                Service_Request__c,
                Round_Type__c,
                Status__c,
                Team__c,
                Due_Date__c,
                Returned_On__c,
                Summary__c,
                (SELECT Id, Step_Key__c, Scope__c, Targets__c, Title__c, Comment__c, Outcome__c FROM Review_Items__r ORDER BY Name)
            FROM Review_Round__c
            WHERE Service_Request__c IN :requestIds AND Status__c = 'open'
            ORDER BY Returned_On__c DESC
        ];
        return (List<Review_Round__c>) readable(rows);
    }

    /** Licensed activities of the given applications. */
    public static List<Licensed_Activity__c> licensedActivities(Set<Id> requestIds) {
        if (requestIds == null || requestIds.isEmpty()) {
            return new List<Licensed_Activity__c>();
        }
        List<Licensed_Activity__c> rows = [
            SELECT Id, Service_Request__c, Business_Activity__c, Main__c
            FROM Licensed_Activity__c
            WHERE Service_Request__c IN :requestIds
            ORDER BY CreatedDate
        ];
        return (List<Licensed_Activity__c>) readable(rows);
    }

    /** The rows without the fields the running user cannot read; unchanged for a portal applicant (see OnbAccess.actsAsPortalUser). */
    private static List<SObject> readable(List<SObject> rows) {
        return OnbAccess.actsAsPortalUser() ? rows : Security.stripInaccessible(AccessType.READABLE, rows).getRecords();
    }
}

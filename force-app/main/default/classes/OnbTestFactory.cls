@IsTest
public class OnbTestFactory {
    public static final Map<String, String> FZLLC_ANSWERS = new Map<String, String>{
        'entity' => 'fzllc',
        'holders' => 'individuals',
        'facility' => 'office',
        'regulated' => 'no'
    };

    public static Contact contact(String lastName) {
        Contact c = new Contact(FirstName = 'Test', LastName = lastName, Email = lastName.toLowerCase() + '@example.com');
        insert c;
        return c;
    }

    public static Service_Request__c request(Id applicantId, String status, Map<String, Object> data) {
        return requests(applicantId, status, data, 1)[0];
    }

    public static List<Service_Request__c> requests(Id applicantId, String status, Map<String, Object> data, Integer count) {
        Account a = new Account(Name = 'Test Co');
        insert a;
        List<Service_Request__c> rows = new List<Service_Request__c>();
        for (Integer i = 0; i < count; i++) {
            rows.add(
                new Service_Request__c(
                    Service_Code__c = OnbApplicationService.SERVICE_CODE,
                    Status__c = status,
                    Applicant__c = applicantId,
                    Account__c = a.Id,
                    Entity_Type__c = 'fzllc',
                    Holders__c = 'individuals',
                    Facility__c = 'office',
                    Regulated__c = 'no',
                    Name_Approval_Status__c = 'None',
                    Application_Data__c = JSON.serialize(data == null ? new Map<String, Object>() : data)
                )
            );
        }
        insert rows;
        return rows;
    }

    public static Entity_Party__c party(Id requestId, Id contactId, Boolean portalAccess) {
        Entity_Party__c p = new Entity_Party__c(
            Service_Request__c = requestId,
            Contact__c = contactId,
            Party_Name__c = 'Party',
            Party_Type__c = 'Individual',
            Roles__c = 'Director',
            Portal_Access__c = portalAccess
        );
        insert p;
        return p;
    }

    /** An open correction round with one item per (scope, step, targets). */
    public static Review_Round__c openRound(Id requestId, List<List<String>> items) {
        Review_Round__c rr = new Review_Round__c(
            Service_Request__c = requestId,
            Round_Type__c = 'correction',
            Status__c = 'open',
            Team__c = 'Registration team',
            Returned_On__c = Date.today(),
            Due_Date__c = Date.today().addDays(10),
            Summary__c = 'Please correct the items below.'
        );
        insert rr;
        List<Review_Item__c> rows = new List<Review_Item__c>();
        for (List<String> it : items) {
            rows.add(
                new Review_Item__c(
                    Review_Round__c = rr.Id,
                    Scope__c = it[0],
                    Step_Key__c = it[1],
                    Targets__c = it[2],
                    Title__c = 'Fix ' + it[1],
                    Comment__c = 'Officer comment',
                    Outcome__c = 'open'
                )
            );
        }
        insert rows;
        return rr;
    }

    public static Map<String, Object> data(Id requestId) {
        return (Map<String, Object>) JSON.deserializeUntyped(
            [SELECT Application_Data__c FROM Service_Request__c WHERE Id = :requestId].Application_Data__c
        );
    }

    /** A user with no onboarding permission set: object access comes from the Standard User profile only. */
    public static User standardUser() {
        return userWith('Standard User', null);
    }

    /** An onboarding officer or admin: Standard User plus Onb_Admin. */
    public static User officer() {
        return userWith('Standard User', 'Onb_Admin');
    }

    /** The Agentforce agent user: minimum access plus Onb_Agent_Actions only. */
    public static User agentUser() {
        return userWith('Minimum Access - Salesforce', 'Onb_Agent_Actions');
    }

    /** Inserted as the running user in its own runAs block, so tests can go on to insert records (no mixed DML). */
    public static User userWith(String profileName, String permissionSet) {
        Profile p = [SELECT Id FROM Profile WHERE Name IN (:profileName, 'Standard User') ORDER BY Name LIMIT 1];
        String u = 'onb' + Math.abs(Crypto.getRandomInteger()) + '@example.com.test';
        User usr = new User(
            Username = u,
            Email = u,
            LastName = 'OnbTest',
            Alias = 'onbtest',
            ProfileId = p.Id,
            TimeZoneSidKey = 'Asia/Dubai',
            LocaleSidKey = 'en_US',
            EmailEncodingKey = 'UTF-8',
            LanguageLocaleKey = 'en_US'
        );
        System.runAs(new User(Id = UserInfo.getUserId())) {
            insert usr;
            if (permissionSet != null) {
                insert new PermissionSetAssignment(
                    AssigneeId = usr.Id,
                    PermissionSetId = [SELECT Id FROM PermissionSet WHERE Name = :permissionSet].Id
                );
            }
        }
        return usr;
    }
}

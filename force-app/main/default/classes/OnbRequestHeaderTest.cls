@IsTest
private class OnbRequestHeaderTest {
    private static Service_Request__c reload(Id id) {
        return [SELECT Company_Name__c, Service_Name__c FROM Service_Request__c WHERE Id = :id];
    }

    @IsTest
    static void proposedNameAndServiceOnInsert() {
        Contact c = OnbTestFactory.contact('Header');
        Service_Request__c r = OnbTestFactory.request(c.Id, 'Draft', new Map<String, Object>{ 'name1En' => 'Test Alpha' });
        Service_Request__c got = reload(r.Id);
        Assert.areEqual('Test Alpha', got.Company_Name__c);
        Onb_Service__mdt svc = OnbConfig.service();
        Assert.areEqual(svc != null && svc.Code__c == OnbApplicationService.SERVICE_CODE ? svc.Service_Name__c : null, got.Service_Name__c);
    }

    @IsTest
    static void approvedNameWinsOnUpdate() {
        Contact c = OnbTestFactory.contact('Header');
        Service_Request__c r = OnbTestFactory.request(c.Id, 'Under review', new Map<String, Object>{ 'name1En' => 'Test Alpha' });
        r.Name_Approval_Status__c = 'Approved';
        r.Portal_State__c = JSON.serialize(new Map<String, Object>{
            'app' => new Map<String, Object>{ 'nameApproval' => new Map<String, Object>{ 'status' => 'Approved', 'approved' => new Map<String, Object>{ 'en' => 'Alpha Media' } } }
        });
        update r;
        Assert.areEqual('Alpha Media', reload(r.Id).Company_Name__c);
    }

    @IsTest
    static void branchUsesBranchName() {
        Contact c = OnbTestFactory.contact('Header');
        Service_Request__c r = OnbTestFactory.request(c.Id, 'Draft', new Map<String, Object>{ 'name1En' => 'Ignored', 'branchName' => 'Parent Co (Branch)' });
        r.Entity_Type__c = 'branch-uae';
        update r;
        Assert.areEqual('Parent Co (Branch)', reload(r.Id).Company_Name__c);
    }

    @IsTest
    static void blankOrBadDataGivesNoName() {
        Contact c = OnbTestFactory.contact('Header');
        Service_Request__c r = OnbTestFactory.request(c.Id, 'Draft', null);
        Assert.isNull(reload(r.Id).Company_Name__c);
        r.Application_Data__c = 'not json';
        r.Portal_State__c = '[1]';
        update r;
        Assert.isNull(reload(r.Id).Company_Name__c);
    }

    @IsTest
    static void manyRequestsAtOnce() {
        Contact c = OnbTestFactory.contact('Header');
        List<Service_Request__c> rows = OnbTestFactory.requests(c.Id, 'Draft', new Map<String, Object>{ 'name1En' => 'Bulk Co' }, 200);
        Assert.areEqual(200, [SELECT COUNT() FROM Service_Request__c WHERE Company_Name__c = 'Bulk Co' AND Id IN :rows]);
    }
}

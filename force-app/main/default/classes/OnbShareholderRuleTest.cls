@IsTest
public class OnbShareholderRuleTest {
    /** Ownership JSON with one direct shareholder per kind; a company gets a person as its owner. */
    public static Map<String, Object> ownership(List<String> kinds) {
        List<Object> rows = new List<Object>{ new Map<String, Object>{ 'id' => 'C1', 'kind' => 'company' } };
        for (Integer i = 0; i < kinds.size(); i++) {
            rows.add(new Map<String, Object>{ 'id' => 'S' + i, 'parentId' => 'C1', 'kind' => kinds[i], 'share' => 100.0 / kinds.size() });
            if (kinds[i] == 'corporate') {
                rows.add(new Map<String, Object>{ 'id' => 'S' + i + 'a', 'parentId' => 'S' + i, 'kind' => 'individual', 'share' => 100 });
            }
        }
        return new Map<String, Object>{ 'classes' => new List<Object>(), 'rows' => rows };
    }

    private static Integer count(String entity, String holders, List<String> kinds) {
        return OnbShareholderRule.problems(
                new Map<String, Object>{ 'entity' => entity, 'holders' => holders, 'ownership' => ownership(kinds) }
            )
            .size();
    }

    @IsTest
    static void directShareholdersMustMatchTheAnswer() {
        List<String> none = new List<String>();
        List<String> person = new List<String>{ 'individual' };
        List<String> company = new List<String>{ 'corporate' };
        List<String> both = new List<String>{ 'individual', 'corporate' };

        Assert.areEqual(0, count('fzllc', 'individuals', person));
        Assert.areEqual(1, count('fzllc', 'individuals', both));
        Assert.areEqual(2, count('fzllc', 'individuals', company), 'a company, and no individual');
        Assert.areEqual(1, count('fzllc', 'individuals', none));

        Assert.areEqual(0, count('fzllc', 'corporates', company), 'the person behind the company is not a direct shareholder');
        Assert.areEqual(1, count('fzllc', 'corporates', both));
        Assert.areEqual(2, count('fzllc', 'corporates', person));

        Assert.areEqual(0, count('fzllc', 'mixed', both));
        Assert.areEqual(1, count('fzllc', 'mixed', person));
        Assert.areEqual(1, count('fzllc', 'mixed', company));
        Assert.areEqual(2, count('fzllc', 'mixed', none));
    }

    @IsTest
    static void noRuleWhenNotAskedOrNotAnswered() {
        Assert.areEqual(0, count('branch-uae', 'mixed', new List<String>()), 'branches have no shareholders');
        Assert.areEqual(0, count('fzllc', null, new List<String>{ 'corporate' }));
        Assert.areEqual(0, OnbShareholderRule.problems(new Map<String, Object>()).size());
    }

    @IsTest
    static void submissionIsRefusedUntilTheShareholdersMatch() {
        Contact c = OnbTestFactory.contact('Applicant');
        Map<String, Object> data = new Map<String, Object>{
            'entity' => 'fzllc', 'holders' => 'mixed', 'ownership' => ownership(new List<String>{ 'individual' })
        };
        Service_Request__c r = OnbTestFactory.request(c.Id, 'Draft', data);
        OnbAccess.portalContactOverride = c.Id;

        Test.startTest();
        OnbPortalController.SaveResult draft = OnbPortalController.saveRequest(r.Id, '{"website":"x.example.com"}', null, null, 'Draft');
        OnbPortalController.SaveResult refused = OnbPortalController.saveRequest(r.Id, '{}', null, null, 'Under review');
        String fixed = JSON.serialize(new Map<String, Object>{ 'ownership' => ownership(new List<String>{ 'individual', 'corporate' }) });
        OnbPortalController.SaveResult ok = OnbPortalController.saveRequest(r.Id, fixed, null, null, 'Under review');
        Test.stopTest();

        Assert.isTrue(draft.success, 'an incomplete draft can be saved');
        Assert.isFalse(refused.success);
        Assert.areEqual('Draft', refused.request.status);
        Assert.isTrue(refused.message.contains('at least one company'), refused.message);
        Assert.isTrue(ok.success, ok.message);
        Assert.areEqual('Under review', ok.request.status);
    }
}

@IsTest
private class OnbSetupServiceTest {
    @IsTest
    static void asksEntityFirst() {
        OnbSetupService.Recommendation rec = OnbSetupService.evaluate(new Map<String, String>());
        Assert.isFalse(rec.complete);
        Assert.areEqual('entity', rec.missingQuestions[0].key);
    }

    @IsTest
    static void completeFzllcByLabel() {
        OnbSetupService.Recommendation rec = OnbSetupService.evaluate(
            new Map<String, String>{
                'entity' => 'Free zone company (FZ-LLC)',
                'holders' => 'individuals',
                'facility' => 'office',
                'regulated' => 'no'
            }
        );
        Assert.isTrue(rec.complete, String.valueOf(rec.missingQuestions));
        Assert.areEqual('fzllc', rec.entityType);
        Assert.isTrue(rec.nameApprovalRequired);
        Assert.isFalse(rec.requiredRoles.isEmpty());
        Assert.isNotNull(rec.fees);
    }

    @IsTest
    static void branchSkipsHoldersQuestion() {
        OnbSetupService.Recommendation rec = OnbSetupService.evaluate(
            new Map<String, String>{ 'entity' => 'branch-uae', 'facility' => 'flexi', 'regulated' => 'no' }
        );
        Assert.isTrue(rec.complete, 'holders applies only to FZ-LLC');
        Assert.isFalse(rec.hasShareCapital);
    }

    @IsTest
    static void invalidAnswerIsReported() {
        OnbSetupService.Recommendation rec = OnbSetupService.evaluate(new Map<String, String>{ 'entity' => 'sole trader' });
        Assert.isFalse(rec.complete);
        Assert.areEqual(1, rec.invalidAnswers.size());
    }

    @IsTest
    static void feesFromRules() {
        OnbFeeService.Estimate few = OnbFeeService.estimate('fzllc', 3);
        OnbFeeService.Estimate many = OnbFeeService.estimate('fzllc', 7);
        Assert.areEqual(few.totalDueNow + 2000, many.totalDueNow, 'two activities beyond the five included');
        for (OnbFeeService.FeeLine l : many.lines) {
            if (l.key == 'licence') {
                Assert.isFalse(l.payableNow, 'licence fee is waived');
            }
        }
    }
}

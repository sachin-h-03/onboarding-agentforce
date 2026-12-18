@IsTest
private class OnbRulesTest {
    @IsTest
    static void blankConditionAlwaysMatches() {
        Assert.isTrue(OnbRules.matches(null, new Map<String, Object>()));
        Assert.isTrue(OnbRules.matches('', new Map<String, Object>()));
    }

    @IsTest
    static void evaluatesKnownMissingAndMismatch() {
        String whenJson = '[{"entity":["fzllc"],"holders":["individuals","mixed"]}]';
        Assert.areEqual(OnbRules.Outcome.YES, OnbRules.evaluate(whenJson, new Map<String, Object>{ 'entity' => 'fzllc', 'holders' => 'mixed' }));
        Assert.areEqual(OnbRules.Outcome.UNKNOWN, OnbRules.evaluate(whenJson, new Map<String, Object>{ 'entity' => 'fzllc' }));
        Assert.areEqual(OnbRules.Outcome.NO, OnbRules.evaluate(whenJson, new Map<String, Object>{ 'entity' => 'branch-uae' }));
        Assert.isFalse(OnbRules.matches(whenJson, new Map<String, Object>{ 'entity' => 'FZLLC', 'holders' => 'mixed' }), 'case-sensitive');
    }

    @IsTest
    static void showIfAndHelpers() {
        Assert.isTrue(OnbRules.shown(null, new Map<String, Object>()));
        Assert.isTrue(OnbRules.shown('{"field":"smsUpdates","equals":true}', new Map<String, Object>{ 'smsUpdates' => true }));
        Assert.isFalse(OnbRules.shown('{"field":"smsUpdates","equals":true}', new Map<String, Object>{ 'smsUpdates' => false }));
        Assert.isTrue(OnbRules.isBlank('  '));
        Assert.isTrue(OnbRules.isBlank(new List<Object>()));
        Assert.isFalse(OnbRules.isBlank('x'));
        Assert.isTrue(OnbRules.isTrue('true'));
        Assert.isNull(OnbRules.text(null));
    }
}

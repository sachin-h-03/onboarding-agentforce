@IsTest
private class OnbFieldValidatorTest {
    static Onb_Field_Rule__mdt rule(String fieldName) {
        return OnbConfig.fieldRulesByName().get(fieldName);
    }

    @IsTest
    static void validatesEachType() {
        Assert.isNull(OnbFieldValidator.check(rule('contactEmail'), 'a@b.ae').error);
        Assert.isNotNull(OnbFieldValidator.check(rule('contactEmail'), 'not-an-email').error);
        Assert.isNull(OnbFieldValidator.check(rule('website'), 'https://falcon.ae').error);
        Assert.isNotNull(OnbFieldValidator.check(rule('website'), 'no spaces allowed .x').error);
        Assert.areEqual('+971501234567', OnbFieldValidator.check(rule('contactMobile'), '+971 50 123 4567').value);
        Assert.isNotNull(OnbFieldValidator.check(rule('contactMobile'), 'call me').error);
        Assert.areEqual(true, OnbFieldValidator.check(rule('smsUpdates'), 'Yes').value);
        Assert.isNotNull(OnbFieldValidator.check(rule('smsUpdates'), 'maybe').error);
        Assert.isNotNull(OnbFieldValidator.check(rule('name1En'), 'x'.repeat(300)).error);
    }

    @IsTest
    static void optionsAcceptCodeOrLabel() {
        Onb_Field_Rule__mdt r = rule('correspondenceLang');
        Onb_Option__mdt first = OnbConfig.options(r.Options_List__c)[0];
        Assert.areEqual(first.Value__c, OnbFieldValidator.check(r, OnbConfig.optionLabel(first).toUpperCase()).value);
        Assert.areEqual(first.Value__c, OnbFieldValidator.check(r, first.Value__c).value);
        Assert.isNotNull(OnbFieldValidator.check(r, 'Klingon').error);
    }

    @IsTest
    static void dependentOptionsAcceptAnyParentsValue() {
        Onb_Field_Rule__mdt building = rule('building');
        Onb_Option__mdt opt = OnbConfig.options(building.Options_List__c)[0];
        Assert.isNotNull(opt.Parent_Value__c, 'building options belong to a zone');
        Assert.areEqual(opt.Value__c, OnbFieldValidator.check(building, opt.Value__c).value);
        Assert.isNotNull(OnbFieldValidator.check(building, 'Nowhere House').error);
    }

    @IsTest
    static void stepFieldsExcludeRecordForms() {
        Set<String> forms = new Set<String>();
        for (Onb_Field_Rule__mdt f : OnbConfig.allFieldRules()) {
            forms.add(f.Form__c);
        }
        Assert.isTrue(forms.containsAll(new Set<String>{ 'step', 'officer', 'ubo', 'payment' }), String.valueOf(forms));
        for (Onb_Field_Rule__mdt f : OnbConfig.fieldRules()) {
            Assert.areEqual('step', f.Form__c, f.DeveloperName + ' is not a form step field');
        }
    }

    @IsTest
    static void requiredFieldCannotBeCleared() {
        Assert.isNotNull(OnbFieldValidator.check(rule('contactEmail'), '').error);
        Assert.isNull(OnbFieldValidator.check(rule('website'), '').error, 'optional field may be cleared');
    }
}

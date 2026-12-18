@IsTest
private class OnbJourneyServiceTest {
    static Map<String, Object> journey() {
        return (Map<String, Object>) JSON.deserializeUntyped(OnbJourneyService.liveJson());
    }

    static Map<String, Object> byKey(Object items, String keyField, String key) {
        for (Object o : (List<Object>) items) {
            Map<String, Object> m = (Map<String, Object>) o;
            if (m.get(keyField) == key) {
                return m;
            }
        }
        return null;
    }

    @IsTest
    static void buildsEveryPartThePortalImports() {
        Map<String, Object> j = journey();
        for (String k : new List<String>{
            'SERVICE', 'STAGE_INFO', 'COUNTRIES', 'GCC', 'DIAL', 'ROLES', 'QUESTIONS', 'FACILITY_LABEL', 'DOCUMENT_DEFAULTS', 'DEFINITION',
            'NAME_APPROVAL', 'NOTARIZATION_SERVICE', 'OFFICER_FIELDS', 'UBO_FIELDS', 'PAYMENT_FIELD', 'PRICING', 'STEP_GUIDE', 'version'
        }) {
            Assert.isNotNull(j.get(k), k + ' is missing');
        }
        Assert.areEqual(OnbConfig.service().Service_Name__c, ((Map<String, Object>) j.get('SERVICE')).get('name'));
        Assert.isTrue(new Set<Object>((List<Object>) j.get('COUNTRIES')).containsAll(new Set<Object>((List<Object>) j.get('GCC'))), 'GCC countries are countries');
        Assert.isFalse(((List<Object>) j.get('GCC')).isEmpty());
        Map<String, Object> stage2 = (Map<String, Object>) ((Map<String, Object>) j.get('STAGE_INFO')).get('2');
        Assert.areEqual(stage2.get('short') + ' · ' + stage2.get('title'), stage2.get('label'));
        Assert.areEqual(OnbJourneyService.liveJson(), OnbJourneyService.liveJson(), 'built once per transaction');
    }

    @IsTest
    static void stepsSectionsFieldsAndDocumentsFollowTheMetadata() {
        Map<String, Object> def = (Map<String, Object>) journey().get('DEFINITION');
        List<Object> steps = (List<Object>) def.get('steps');
        Assert.areEqual(OnbConfig.steps().size(), steps.size());

        Map<String, Object> initial = byKey(steps, 'key', 'initial');
        Map<String, Object> contact = byKey(initial.get('sections'), 'key', 'contact');
        Map<String, Object> building = byKey(contact.get('fields'), 'name', 'building');
        Map<String, Object> optionsBy = (Map<String, Object>) building.get('optionsBy');
        Assert.areEqual('zone', optionsBy.get('field'), 'dependent options name their controlling field');
        Map<String, Object> zone = byKey(contact.get('fields'), 'name', 'zone');
        for (Object o : (List<Object>) zone.get('options')) {
            String v = (String) ((Map<String, Object>) o).get('v');
            Assert.isTrue(((Map<String, Object>) optionsBy.get('map')).containsKey(v), 'every zone has its buildings: ' + v);
        }
        Map<String, Object> branchName = byKey(initial.get('sections'), 'key', 'branchName');
        Assert.isTrue(((Map<String, Object>) branchName.get('when')).containsKey('entity'), 'section condition');

        Map<String, Object> officers = byKey(steps, 'key', 'officers');
        Assert.isTrue(((Map<String, Object>) officers.get('roleRulesBy')).containsKey('fzllc'), 'role rules from the entity types');

        Map<String, Object> docs = byKey(steps, 'key', 'documents');
        Assert.areEqual(2, docs.get('stage'));
        Map<String, Object> corp = byKey(docs.get('uploads'), 'key', 'corpDocs');
        Map<String, Object> corpWhen = (Map<String, Object>) corp.get('when');
        Assert.isTrue(corpWhen.containsKey('holders'), 'the document keeps its own condition: ' + corpWhen);

        List<Object> groups = (List<Object>) def.get('sections');
        Assert.isFalse(groups.isEmpty(), 'steps grouped into numbered sections');
        Assert.isTrue(((List<Object>) ((Map<String, Object>) groups[0]).get('steps')).size() > 1);
    }

    @IsTest
    static void recordFormsAndQuestionsUseOptionRecords() {
        Map<String, Object> j = journey();
        Map<String, Object> nationality = byKey(j.get('OFFICER_FIELDS'), 'name', 'nationality');
        Assert.areEqual(((List<Object>) j.get('COUNTRIES')).size(), ((List<Object>) nationality.get('options')).size());
        Map<String, Object> pay = (Map<String, Object>) j.get('PAYMENT_FIELD');
        Assert.areEqual('radio', pay.get('type'));

        Map<String, Object> entity = byKey(j.get('QUESTIONS'), 'key', 'entity');
        Map<String, Object> fzllc = byKey(entity.get('options'), 'v', 'fzllc');
        Assert.areEqual(OnbConfig.entityType('fzllc').Legal_Form__c, fzllc.get('legal'));
        Assert.isNotNull(fzllc.get('label'));
        Map<String, Object> holders = byKey(j.get('QUESTIONS'), 'key', 'holders');
        Assert.isNotNull(holders.get('when'), 'question condition');
        Assert.isFalse(((Map<String, Object>) j.get('FACILITY_LABEL')).isEmpty());
    }

    @IsTest
    static void activitiesComeFromRecordsWhenThereAreAny() {
        Assert.isNull(journey().get('ACTIVITIES'), 'no records: the portal keeps its built-in catalogue');
        insert new Business_Activity__c(Name = 'Podcast Production', Category__c = 'Music', Description__c = 'Audio shows', Active__c = true);
        insert new Business_Activity__c(Name = 'Retired Activity', Category__c = 'Music', Active__c = false);
        List<Object> acts = (List<Object>) ((Map<String, Object>) JSON.deserializeUntyped(JSON.serialize(OnbJourneyService.build()))).get('ACTIVITIES');
        Assert.areEqual(1, acts.size(), 'active activities only');
        Assert.areEqual('Podcast Production', ((Map<String, Object>) acts[0]).get('name'));
    }

    @IsTest
    static void keepsTheFirstSubmittedJourney() {
        Service_Request__c stored = new Service_Request__c();
        Service_Request__c upd = new Service_Request__c();
        OnbJourneyService.snapshot(stored, upd);
        Assert.areEqual(OnbJourneyService.liveJson(), upd.Journey_Snapshot__c);
        Assert.areEqual(journey().get('version'), upd.Journey_Version__c);

        Service_Request__c resubmitted = new Service_Request__c(Journey_Version__c = 'first', Journey_Snapshot__c = '{"version":"first"}');
        Service_Request__c upd2 = new Service_Request__c();
        OnbJourneyService.snapshot(resubmitted, upd2);
        Assert.isNull(upd2.Journey_Snapshot__c, 'a resubmission keeps the first journey');
        Assert.areEqual('{"version":"first"}', OnbJourneyService.forRequest(resubmitted));
        Assert.areEqual(OnbJourneyService.liveJson(), OnbJourneyService.forRequest(new Service_Request__c()));
    }

    @IsTest
    static void conditionsAndListsAreParsed() {
        Map<String, Object> w = OnbJourneyService.whenOf('[{"entity":["fzllc"]},{"holders":["mixed"]}]');
        Assert.areEqual(new Set<String>{ 'entity', 'holders' }, w.keySet());
        Assert.isTrue(OnbJourneyService.whenOf('{"facility":["production"]}').containsKey('facility'));
        Assert.isNull(OnbJourneyService.whenOf(null));
        Assert.isNull(OnbJourneyService.whenOf('[]'));
        Assert.areEqual(new List<String>{ 'One', 'Two' }, OnbJourneyService.lines('One\r\n\n Two '));
    }
}

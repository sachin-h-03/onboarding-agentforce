@IsTest
private class OnbShowReplyOptionsActionTest {
    private static OnbShowReplyOptionsAction.Request req(String kind, String question, String answersJson, String text) {
        OnbShowReplyOptionsAction.Request r = new OnbShowReplyOptionsAction.Request();
        r.kind = kind;
        r.question = question;
        r.answersJson = answersJson;
        r.text = text;
        return r;
    }

    private static OnbShowReplyOptionsAction.Result run(OnbShowReplyOptionsAction.Request r) {
        return OnbShowReplyOptionsAction.run(new List<OnbShowReplyOptionsAction.Request>{ r })[0];
    }

    private static List<Object> options(OnbShowReplyOptionsAction.Result res) {
        return (List<Object>) ((Map<String, Object>) JSON.deserializeUntyped(res.card.cardJson)).get('options');
    }

    private static String say(Object option) {
        return (String) ((Map<String, Object>) option).get('say');
    }

    @IsTest
    static void confirmMenuAndNext() {
        System.runAs(OnbTestFactory.agentUser()) {
            List<OnbShowReplyOptionsAction.Result> res = OnbShowReplyOptionsAction.run(new List<OnbShowReplyOptionsAction.Request>{
                req('confirm', null, null, null), req(' Menu ', null, null, null), req('next', null, null, null)
            });
            Assert.areEqual('Yes, save', say(options(res[0])[0]));
            Assert.areEqual(2, options(res[0]).size());
            Assert.areEqual(3, options(res[1]).size());
            Assert.areEqual(2, options(res[2]).size());
        }
    }

    @IsTest
    static void setupOptionsComeFromConfiguration() {
        System.runAs(OnbTestFactory.agentUser()) {
            OnbShowReplyOptionsAction.Result first = run(req('setup', null, '{}', null));
            Assert.isTrue(first.success, first.message);
            Assert.areEqual(OnbConfig.options(OnbConfig.driverList('entity')).size(), options(first).size());

            OnbShowReplyOptionsAction.Result named = run(req('setup', 'regulated', null, null));
            Assert.isTrue(say(options(named)[0]).length() > 3, 'a bare Yes or No is sent with its question');
        }
    }

    @IsTest
    static void setupProblemsAreReportedNotThrown() {
        System.runAs(OnbTestFactory.agentUser()) {
            Assert.isFalse(run(req('setup', null, JSON.serialize(OnbTestFactory.FZLLC_ANSWERS), null)).success, 'nothing left to ask');
            Assert.isFalse(run(req('setup', 'colour', null, null)).success);
            Assert.isFalse(run(req('setup', null, 'not json', null)).success);
        }
    }

    @IsTest
    static void activitiesAreRankedAndOnlyFromTheCatalogue() {
        insert new List<Business_Activity__c>{
            new Business_Activity__c(Name = 'Film Production', Category__c = 'Film & TV', Description__c = 'Producing films', Active__c = true),
            new Business_Activity__c(Name = 'Advertising', Category__c = 'General Media', Description__c = 'Campaigns in film and print', Active__c = true),
            new Business_Activity__c(Name = 'Film Archive', Category__c = 'Film & TV', Active__c = false)
        };
        System.runAs(OnbTestFactory.agentUser()) {
            OnbShowReplyOptionsAction.Result res = run(req('activities', null, null, 'We are producing short film content'));
            Assert.isTrue(res.success, res.message);
            Assert.areEqual('Add the activity Film Production', say(options(res)[0]));
            Assert.areEqual(2, options(res).size(), 'Advertising mentions film in its description');
            Assert.isFalse(res.card.cardJson.contains('Film Archive'), 'inactive');
            Assert.isFalse(run(req('activities', null, null, 'zzzz qqqq')).success);
            Assert.isFalse(run(req('activities', null, null, null)).success);
        }
    }

    @IsTest
    static void ownChoicesAreCleanedAndCapped() {
        System.runAs(OnbTestFactory.agentUser()) {
            Assert.areEqual(2, options(run(req('choices', null, null, 'One | Two |one| '))).size());
            Assert.areEqual(8, options(run(req('choices', null, null, '1|2|3|4|5|6|7|8|9|10'))).size());
            Assert.isFalse(run(req(null, null, null, null)).success);
        }
    }

    @IsTest
    static void cardSurvivesTheChatRoundTrip() {
        Assert.areEqual('', new OnbReplyOptionsCard().cardJson);
        OnbReplyOptionsCard back = (OnbReplyOptionsCard) JSON.deserialize(JSON.serialize(new OnbReplyOptionsCard('{}')), OnbReplyOptionsCard.class);
        Assert.areEqual('{}', back.cardJson);
    }
}

/**
 * Direct shareholders must match the set-up answer "Who will own the company?" (holders):
 *   individuals  people only, at least one
 *   corporates   companies only, at least one
 *   mixed        at least one person and at least one company
 * Owners deeper in the structure may be either. No rule when the question is not asked (branches) or not answered.
 * The portal applies the same rule while the applicant works: lwc/onbOwnershipModel (holderChecks).
 */
public with sharing class OnbShareholderRule {
    private static final String DRIVER = 'holders';

    /** Problems for the form answers (Application_Data__c): the ownership rows held directly under the company. */
    public static List<String> problems(Map<String, Object> data) {
        Integer people = 0;
        Integer companies = 0;
        List<Object> rows = OnbAi.items(OnbAi.obj(data.get('ownership')).get('rows'));
        Set<String> roots = new Set<String>();
        for (Object o : rows) {
            Map<String, Object> row = OnbAi.obj(o);
            if (OnbAi.text(row.get('kind')) == 'company') {
                roots.add(OnbAi.text(row.get('id')));
            }
        }
        for (Object o : rows) {
            Map<String, Object> row = OnbAi.obj(o);
            if (!roots.contains(OnbAi.text(row.get('parentId')))) {
                continue;
            }
            String kind = OnbAi.text(row.get('kind'));
            if (kind == 'individual') {
                people++;
            } else if (kind == 'corporate') {
                companies++;
            }
        }
        return problems(data, people, companies);
    }

    /** Problems for a number of direct shareholders of each kind. answers: the set-up answers. */
    public static List<String> problems(Map<String, Object> answers, Integer people, Integer companies) {
        List<String> out = new List<String>();
        String holders = OnbRules.text(answers.get(DRIVER));
        if (!asked(answers) || !new Set<String>{ 'individuals', 'corporates', 'mixed' }.contains(holders)) {
            return out;
        }
        if (holders == 'individuals' && companies > 0) {
            out.add('Only individuals can be shareholders, but ' + companies + ' direct shareholder(s) are companies.');
        }
        if (holders == 'corporates' && people > 0) {
            out.add('Only companies can be shareholders, but ' + people + ' direct shareholder(s) are individuals.');
        }
        if (holders != 'corporates' && people == 0) {
            out.add('Add at least one individual as a direct shareholder.');
        }
        if (holders != 'individuals' && companies == 0) {
            out.add('Add at least one company as a direct shareholder.');
        }
        return out;
    }

    private static Boolean asked(Map<String, Object> answers) {
        for (Onb_Driver__mdt d : OnbConfig.drivers()) {
            if (d.Driver_Key__c == DRIVER) {
                return OnbRules.matches(d.When_Json__c, answers);
            }
        }
        return false;
    }
}

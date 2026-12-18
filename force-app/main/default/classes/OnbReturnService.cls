/** The open review round of an application (documents request or correction), explained item by item. */
public with sharing class OnbReturnService {
    public class ReturnItem {
        public String stepKey;
        public String stepTitle;
        public String scope;
        public List<String> targets = new List<String>();
        public List<String> targetLabels = new List<String>();
        public String title;
        public String officerComment;
        public String outcome;
    }

    public class ReturnRound {
        public Boolean open = false;
        public String roundType;
        public String team;
        public Date returnedOn;
        public Date dueDate;
        public Integer daysLeft;
        public String summary;
        public List<ReturnItem> items = new List<ReturnItem>();
    }

    public static Map<Id, ReturnRound> openRounds(Set<Id> requestIds) {
        Map<Id, ReturnRound> out = new Map<Id, ReturnRound>();
        for (Id id : requestIds) {
            out.put(id, new ReturnRound());
        }
        Map<String, Onb_Step__mdt> steps = OnbConfig.stepsByKey();
        Map<String, Onb_Field_Rule__mdt> fields = OnbConfig.fieldRulesByName();
        Map<String, String> docLabels = new Map<String, String>();
        for (Onb_Document_Rule__mdt d : OnbConfig.documentRules()) {
            docLabels.put(d.Requirement_Key__c, d.Label__c);
        }
        for (Review_Round__c rr : OnbApplicationSelector.openRounds(requestIds)) {
            ReturnRound round = out.get(rr.Service_Request__c);
            if (round.open) {
                continue; // newest open round only
            }
            round.open = true;
            round.roundType = rr.Round_Type__c;
            round.team = rr.Team__c;
            round.returnedOn = rr.Returned_On__c;
            round.dueDate = rr.Due_Date__c;
            round.daysLeft = rr.Due_Date__c == null ? null : Date.today().daysBetween(rr.Due_Date__c);
            round.summary = rr.Summary__c;
            for (Review_Item__c it : rr.Review_Items__r) {
                ReturnItem item = new ReturnItem();
                item.stepKey = it.Step_Key__c;
                item.stepTitle = steps.containsKey(it.Step_Key__c) ? steps.get(it.Step_Key__c).Title__c : it.Step_Key__c;
                item.scope = it.Scope__c;
                item.title = it.Title__c;
                item.officerComment = it.Comment__c;
                item.outcome = it.Outcome__c;
                if (String.isNotBlank(it.Targets__c)) {
                    for (String t : it.Targets__c.split(',')) {
                        String k = t.trim();
                        item.targets.add(k);
                        String label = it.Scope__c == 'docs' ? docLabels.get(k) : (fields.containsKey(k) ? fields.get(k).Label__c : null);
                        item.targetLabels.add(label == null ? k : label);
                    }
                }
                round.items.add(item);
            }
        }
        return out;
    }
}

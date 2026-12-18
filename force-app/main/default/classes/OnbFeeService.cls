/** Stage 1 fees from Onb_Fee__mdt: the NER fee, activities beyond the included number, and the (waived) licence fee. */
public with sharing class OnbFeeService {
    public class FeeLine {
        public String key;
        public String label;
        public Decimal amount;
        public Boolean payableNow;
        public String note;
    }

    public class Estimate {
        public String currencyCode;
        public Decimal totalDueNow = 0;
        public Integer activityCount = 0;
        public Integer includedActivities = 0;
        public List<FeeLine> lines = new List<FeeLine>();
    }

    public static Estimate estimate(String entityType, Integer activityCount) {
        Estimate e = new Estimate();
        e.activityCount = activityCount == null ? 0 : activityCount;
        for (Onb_Fee__mdt f : OnbConfig.fees()) {
            if (String.isNotBlank(f.Entity_Type__c) && !f.Entity_Type__c.equals(entityType)) {
                continue;
            }
            e.currencyCode = f.Currency_Code__c;
            FeeLine l = new FeeLine();
            l.key = f.Fee_Key__c;
            l.label = f.Label__c;
            l.payableNow = f.Payable_Now__c;
            l.amount = f.Amount__c;
            if (f.Fee_Key__c == 'extra_activity') {
                e.includedActivities = f.Included_Count__c == null ? 0 : f.Included_Count__c.intValue();
                Integer extra = Math.max(0, e.activityCount - e.includedActivities);
                if (extra == 0) {
                    continue;
                }
                l.amount = f.Amount__c * extra;
                l.note = extra + ' activit' + (extra == 1 ? 'y' : 'ies') + ' beyond the ' + e.includedActivities + ' included';
            }
            if (f.Waived_Years__c != null && f.Waived_Years__c > 0) {
                l.payableNow = false;
                Integer years = f.Waived_Years__c.intValue();
                l.note = 'Waived for the first ' + (years == 1 ? 'year' : years + ' years');
            }
            if (l.payableNow) {
                e.totalDueNow += l.amount;
            }
            e.lines.add(l);
        }
        return e;
    }
}

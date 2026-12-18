/** Agent action: the fees for a legal form and number of activities, from the fee rules. */
public with sharing class OnbGetFeeEstimateAction {
    public class Request {
        @InvocableVariable(label='Entity Type' description='Entity type code, as returned by Evaluate Setup Options.' required=true)
        public String entityType;
        @InvocableVariable(label='Activity Count' description='Number of business activities. Defaults to 1.')
        public Integer activityCount;
    }

    public class Result {
        @InvocableVariable(label='Success' description='True when an estimate was produced.')
        public Boolean success = false;
        @InvocableVariable(label='Message' description='Short explanation, safe to repeat to the user.')
        public String message;
        @InvocableVariable(label='Total Due Now' description='Total payable at submission.')
        public Decimal totalDueNow;
        @InvocableVariable(label='Currency' description='Currency code, for example AED.')
        public String currencyCode;
        @InvocableVariable(label='Fee Lines JSON' description='Fee lines: label, amount, payableNow, note. Quote only these amounts.')
        public String linesJson;
    }

    @InvocableMethod(
        label='Get Fee Estimate'
        description='Returns the fees for a company setup from the fee rules. Never state a fee that is not in the result.'
        category='Onboarding'
    )
    public static List<Result> run(List<Request> requests) {
        List<Result> results = new List<Result>();
        for (Request req : requests) {
            Result res = new Result();
            results.add(res);
            if (OnbConfig.entityType(req.entityType) == null) {
                res.message = 'Unknown entity type "' + req.entityType + '". Use one of: ' + String.join(OnbConfig.entityTypeCodes(), ', ') + '.';
                continue;
            }
            Integer count = req.activityCount == null || req.activityCount < 1 ? 1 : req.activityCount;
            OnbFeeService.Estimate e = OnbFeeService.estimate(req.entityType, count);
            res.success = true;
            res.totalDueNow = e.totalDueNow;
            res.currencyCode = e.currencyCode;
            res.linesJson = OnbActionSupport.toJson(e.lines);
            res.message = 'Due now: ' + e.currencyCode + ' ' + e.totalDueNow.format() + '.';
        }
        return results;
    }
}
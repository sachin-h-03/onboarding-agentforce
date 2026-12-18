/** Agent action: from the driving-question answers, the open questions and what the company setup will need. */
public with sharing class OnbEvaluateSetupOptionsAction {
    public class Request {
        @InvocableVariable(
            label='Answers JSON'
            description='Answers so far as a JSON object keyed by question: entity, holders, facility, regulated. Values may be the code or the option label. Use {} when nothing is answered yet.'
        )
        public String answersJson;
    }

    public class Result {
        @InvocableVariable(label='Success' description='True when the answers could be evaluated.')
        public Boolean success = false;
        @InvocableVariable(label='Message' description='Short explanation, safe to repeat to the user.')
        public String message;
        @InvocableVariable(label='Complete' description='True when every applicable question is answered with a valid option.')
        public Boolean complete = false;
        @InvocableVariable(label='Next Question JSON' description='The next question to ask: key, title, help and options. Empty when complete.')
        public String nextQuestionJson;
        @InvocableVariable(label='Answers JSON' description='The valid answers so far as codes. Pass this back unchanged on the next call and when creating the draft.')
        public String answersJson;
        @InvocableVariable(label='Recommendation JSON' description='Legal form, required roles, steps, documents and fee estimate. Only state what is in here.')
        public String recommendationJson;
    }

    @InvocableMethod(
        label='Evaluate Setup Options'
        description='Works out which setup question to ask next and, once all are answered, the legal form, required officer roles, steps, documents and fees. Rules decide; do not guess any of these.'
        category='Onboarding'
    )
    public static List<Result> run(List<Request> requests) {
        List<Result> results = new List<Result>();
        for (Request req : requests) { // configuration is cached, so no queries per row after the first
            Result res = new Result();
            results.add(res);
            try {
                OnbSetupService.Recommendation rec = OnbSetupService.evaluate(OnbActionSupport.stringMap(req.answersJson));
                res.success = true;
                res.complete = rec.complete;
                res.answersJson = JSON.serialize(rec.answers);
                res.recommendationJson = OnbActionSupport.toJson(rec);
                if (!rec.complete) {
                    res.nextQuestionJson = OnbActionSupport.toJson(rec.missingQuestions[0]);
                }
                res.message = !rec.invalidAnswers.isEmpty()
                    ? String.join(rec.invalidAnswers, ' ')
                    : (rec.complete ? 'All setup questions are answered.' : rec.missingQuestions.size() + ' question(s) left.');
            } catch (OnbException e) {
                res.message = e.getMessage();
            }
        }
        return results;
    }
}
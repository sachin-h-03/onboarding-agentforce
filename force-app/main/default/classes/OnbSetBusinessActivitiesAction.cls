/** Agent action: adds or removes business activities on a draft and sets the main activity, after the applicant confirmed. */
public with sharing class OnbSetBusinessActivitiesAction {
    public class Request {
        @InvocableVariable(label='Contact Id' description='Verified contact id from the session. Never ask the user for it.' required=true)
        public String contactId;
        @InvocableVariable(label='Application Id' description='Id of the application, from Get My Applications.' required=true)
        public String applicationId;
        @InvocableVariable(
            label='Activities To Add'
            description='Business activities to add, comma separated, for example "Film Production, Animation". Use the names the applicant gave; they are matched to the activity list.'
        )
        public String addActivities;
        @InvocableVariable(label='Activities To Remove' description='Business activities to remove, comma separated. Leave empty when nothing is removed.')
        public String removeActivities;
        @InvocableVariable(
            label='Main Activity'
            description='The activity the applicant chose as the main one. Leave empty to keep the current main activity (the first activity becomes main when none is set).'
        )
        public String mainActivity;
        @InvocableVariable(label='Confirmed' description='True only after the applicant explicitly confirmed these activities.' required=true)
        public Boolean confirmed;
        @InvocableVariable(label='Session Id' description='Conversation session id, for the audit log.')
        public String sessionId;
    }

    public class Result {
        @InvocableVariable(label='Success' description='True when the activities were saved or were already saved.')
        public Boolean success = false;
        @InvocableVariable(label='Message' description='Short explanation, safe to repeat to the user.')
        public String message;
        @InvocableVariable(label='Activities' description='All activities on the application after the change, comma separated.')
        public String activities;
        @InvocableVariable(label='Main Activity' description='The main activity after the change.')
        public String mainActivity;
        @InvocableVariable(label='Not Recognised' description='Names that did not match exactly one activity. Ask the applicant to pick from Available Activities.')
        public String notRecognised;
        @InvocableVariable(label='Available Activities' description='The activity list, filled only when a name was not recognised.')
        public String availableActivities;
        @InvocableVariable(label='Extra Activity Fee' description='AED payable for activities beyond the five included.')
        public Integer extraActivityFee;
        @InvocableVariable(label='Readiness Percent' description='Readiness after the change.')
        public Integer percent;
        @InvocableVariable(label='Remaining Gaps JSON' description='Gaps that remain after the change.')
        public String gapsJson;
    }

    @InvocableMethod(
        label='Set Business Activities'
        description='Adds or removes licensed business activities on a draft application and sets the main activity. Matches names to the activity list and reports any it could not match.'
        category='Onboarding'
    )
    public static List<Result> run(List<Request> requests) {
        List<Result> results = new List<Result>();
        List<OnbActivityService.ActivityInput> inputs = new List<OnbActivityService.ActivityInput>();
        List<Integer> positions = new List<Integer>();
        for (Integer i = 0; i < requests.size(); i++) {
            Request req = requests[i];
            results.add(new Result());
            try {
                OnbActivityService.ActivityInput inp = new OnbActivityService.ActivityInput();
                inp.contactId = OnbActionSupport.contact(req.contactId);
                inp.applicationId = OnbActionSupport.toId(req.applicationId);
                inp.add = names(req.addActivities);
                inp.remove = names(req.removeActivities);
                inp.mainActivity = req.mainActivity;
                inp.confirmed = req.confirmed == true;
                inp.sessionId = req.sessionId;
                if (inp.applicationId == null) {
                    throw new OnbException(OnbAccess.NOT_FOUND);
                }
                if (inp.add.isEmpty() && inp.remove.isEmpty() && String.isBlank(inp.mainActivity)) {
                    throw new OnbException('Give at least one activity to add or remove, or a main activity.');
                }
                inputs.add(inp);
                positions.add(i);
            } catch (OnbException e) {
                results[i].message = e.getMessage();
            }
        }
        if (inputs.isEmpty()) {
            return results;
        }
        try {
            List<OnbActivityService.ActivityResult> saved = OnbActivityService.setActivities(inputs);
            String available;
            for (Integer j = 0; j < saved.size(); j++) {
                OnbActivityService.ActivityResult a = saved[j];
                Result res = results[positions[j]];
                res.success = a.success;
                res.message = a.message;
                res.activities = String.join(a.activities, ', ');
                res.mainActivity = a.mainActivity;
                res.extraActivityFee = a.extraActivityFee;
                if (!a.notRecognised.isEmpty()) {
                    res.notRecognised = String.join(a.notRecognised, ', ');
                    if (available == null) {
                        List<String> all = new List<String>();
                        for (Business_Activity__c b : OnbActivityService.catalogue()) {
                            all.add(b.Name + ' (' + b.Category__c + ')');
                        }
                        available = String.join(all, '; ');
                    }
                    res.availableActivities = available;
                }
                if (a.readiness != null) {
                    res.percent = a.readiness.percent;
                    res.gapsJson = OnbActionSupport.toJson(a.readiness.gaps);
                }
            }
        } catch (OnbException e) {
            for (Integer p : positions) {
                results[p].message = e.getMessage();
            }
        }
        return results;
    }

    /** Names from a comma or semicolon separated list, or a JSON array. */
    public static List<String> names(String raw) {
        List<String> out = new List<String>();
        if (String.isBlank(raw)) {
            return out;
        }
        String s = raw.trim();
        if (s.startsWith('[')) {
            try {
                for (Object o : (List<Object>) JSON.deserializeUntyped(s)) {
                    if (o != null && String.isNotBlank(String.valueOf(o))) {
                        out.add(String.valueOf(o).trim());
                    }
                }
                return out;
            } catch (Exception e) {
                s = s.removeStart('[').removeEnd(']');
            }
        }
        for (String part : s.split('[,;\\n]')) {
            String t = part.trim().removeStart('"').removeEnd('"').trim();
            if (String.isNotBlank(t)) {
                out.add(t);
            }
        }
        return out;
    }
}
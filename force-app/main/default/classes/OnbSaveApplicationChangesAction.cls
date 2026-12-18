/**
 * Agent action: saves everything the applicant confirmed in one call - fields, set-up answers, names and business
 * activities - on the application they are working on.
 *
 * The agent does not need to look the application up first: when no application id is given, the action picks the
 * applicant's application itself: the one they last opened in the portal, else the newest draft, else the newest one
 * returned for correction.
 * One call instead of a list-then-save sequence leaves the model fewer steps to skip. The result message says exactly
 * what was and was not saved, and the agent repeats it.
 */
public with sharing class OnbSaveApplicationChangesAction {
    public static final Set<String> EDITABLE = OnbApplicationService.EDITABLE;

    public class Request {
        @InvocableVariable(label='Contact Id' description='Verified contact id from the session. Never ask the user for it. May be empty: the contact of the messaging session is used.')
        public String contactId;
        @InvocableVariable(label='Application Id' description='Optional. Leave empty: the action finds the applicant\'s current application.')
        public String applicationId;
        @InvocableVariable(
            label='Changes JSON'
            description='Field values as a JSON object, for example {"name1En": "Falcon Trading", "contactEmail": "a@b.com"}. Set-up answers use entity, holders, facility, regulated with their codes. Empty when only activities change.'
        )
        public String changesJson;
        @InvocableVariable(
            label='Activities'
            description='The complete list of business activities, comma separated, when the applicant gives their whole list. Replaces the current list. Leave empty otherwise.'
        )
        public String activities;
        @InvocableVariable(label='Activities To Add' description='Activities to add to the current list, comma separated.')
        public String addActivities;
        @InvocableVariable(label='Activities To Remove' description='Activities to remove, comma separated.')
        public String removeActivities;
        @InvocableVariable(label='Main Activity' description='The main business activity, when the applicant names one.')
        public String mainActivity;
        @InvocableVariable(label='Confirmed' description='True when the applicant confirmed these values.' required=true)
        public Boolean confirmed;
        @InvocableVariable(label='Session Id' description='Conversation session id, for the audit log.')
        public String sessionId;
    }

    public class Result {
        @InvocableVariable(label='Success' description='True when at least one value was saved.')
        public Boolean success = false;
        @InvocableVariable(label='Message' description='What was saved and what was not, with reasons. Repeat it to the applicant.')
        public String message;
        @InvocableVariable(label='Application Id' description='The application that was changed.')
        public String applicationId;
        @InvocableVariable(label='Request Number' description='Reference number of the application.')
        public String requestNumber;
        @InvocableVariable(label='Readiness Percent' description='Readiness after the changes.')
        public Integer percent;
        @InvocableVariable(label='Remaining Gaps JSON' description='Gaps that remain after the changes.')
        public String gapsJson;
    }

    @InvocableMethod(
        label='Save Application Changes'
        description='Saves confirmed values on the applicant\'s application in one call: any form field, set-up answers, proposed names, business activities and the main activity. Finds the application itself. Reports exactly what was saved and what was not.'
        category='Onboarding'
    )
    public static List<Result> run(List<Request> requests) {
        List<Result> results = new List<Result>();
        for (Request req : requests) {
            Result res = new Result();
            results.add(res);
            try {
                save(req, res);
            } catch (OnbException e) {
                res.success = false;
                res.message = 'Nothing was saved. ' + e.getMessage();
            }
        }
        return results;
    }

    private static void save(Request req, Result res) {
        Id contactId = OnbActionSupport.contact(req.contactId, req.sessionId, 'SaveApplicationChanges');
        Map<String, Object> changes = canonical(OnbActionSupport.objectMap(req.changesJson));
        List<String> replaceList = OnbSetBusinessActivitiesAction.names(req.activities);
        List<String> addList = OnbSetBusinessActivitiesAction.names(req.addActivities);
        List<String> removeList = OnbSetBusinessActivitiesAction.names(req.removeActivities);
        Boolean activityChange = !replaceList.isEmpty() || !addList.isEmpty() || !removeList.isEmpty() || String.isNotBlank(req.mainActivity);
        if (changes.isEmpty() && !activityChange) {
            throw new OnbException('No values were given to save.');
        }
        if (req.confirmed != true) {
            throw new OnbException('The applicant has not confirmed these values yet.');
        }
        Service_Request__c app = pick(contactId, OnbActionSupport.toId(req.applicationId));
        res.applicationId = app.Id;
        res.requestNumber = app.Name;

        List<String> saved = new List<String>();
        List<String> notSaved = new List<String>();
        OnbReadinessService.Result readiness;

        if (!changes.isEmpty()) {
            OnbApplicationService.UpdateInput inp = new OnbApplicationService.UpdateInput();
            inp.contactId = contactId;
            inp.applicationId = app.Id;
            inp.changes = changes;
            inp.confirmed = true;
            inp.sessionId = req.sessionId;
            OnbApplicationService.UpdateResult u = OnbApplicationService.updateFields(new List<OnbApplicationService.UpdateInput>{ inp })[0];
            for (OnbApplicationService.FieldOutcome f : u.applied) {
                saved.add(label(f) + ': ' + shown(f.newValue));
            }
            for (OnbApplicationService.FieldOutcome f : u.rejected) {
                notSaved.add(label(f) + (String.isBlank(f.reason) ? '' : ' (' + f.reason + ')'));
            }
            if (u.applied.isEmpty() && u.rejected.isEmpty() && String.isNotBlank(u.message) && !u.success) {
                notSaved.add(u.message);
            }
            readiness = u.readiness;
        }

        if (activityChange) {
            OnbActivityService.ActivityInput a = new OnbActivityService.ActivityInput();
            a.contactId = contactId;
            a.applicationId = app.Id;
            a.replaceAll = !replaceList.isEmpty();
            a.add = new List<String>(replaceList);
            a.add.addAll(addList);
            a.remove = removeList;
            a.mainActivity = req.mainActivity;
            a.confirmed = true;
            a.sessionId = req.sessionId;
            OnbActivityService.ActivityResult r = OnbActivityService.setActivities(new List<OnbActivityService.ActivityInput>{ a })[0];
            if (r.success && !String.valueOf(r.message).startsWith('No change')) {
                saved.add('Business activities: ' + String.join(r.activities, ', ') + (r.mainActivity == null ? '' : ' (main: ' + r.mainActivity + ')'));
                if (r.extraActivityFee != null && r.extraActivityFee > 0) {
                    saved.add('Extra activity fee: AED ' + r.extraActivityFee);
                }
            } else if (r.success) {
                saved.add('Business activities unchanged: ' + String.join(r.activities, ', ') + (r.mainActivity == null ? '' : ' (main: ' + r.mainActivity + ')'));
            }
            if (!r.notRecognised.isEmpty()) {
                notSaved.add('Activities not in the activity list: ' + String.join(r.notRecognised, ', '));
            } else if (!r.success && String.isNotBlank(r.message)) {
                notSaved.add(r.message);
            }
            if (r.readiness != null) {
                readiness = r.readiness;
            }
        }

        res.success = !saved.isEmpty();
        List<String> parts = new List<String>();
        if (!saved.isEmpty()) {
            parts.add('Saved on ' + app.Name + ': ' + String.join(saved, '; ') + '.');
        }
        if (!notSaved.isEmpty()) {
            parts.add('Not saved: ' + String.join(notSaved, '; ') + '.');
        }
        if (saved.isEmpty() && notSaved.isEmpty()) {
            parts.add('Nothing changed on ' + app.Name + ': these values were already saved.');
            res.success = true;
        }
        if (readiness != null) {
            res.percent = readiness.percent;
            res.gapsJson = OnbActionSupport.toJson(readiness.gaps);
            parts.add('Readiness is now ' + readiness.percent + '%.');
        }
        res.message = String.join(parts, ' ');
    }

    /** The application to change: the given one when the applicant may act on it, otherwise the one on screen. */
    @TestVisible
    private static Service_Request__c pick(Id contactId, Id requested) {
        return OnbApplicationService.currentApplication(contactId, requested, false);
    }

    /** Everyday names the model may use for a field, normalised (lower case, letters and digits only). */
    private static final Map<String, String> ALIASES = new Map<String, String>{
        'email' => 'contactEmail',
        'emailaddress' => 'contactEmail',
        'companyemail' => 'contactEmail',
        'mobile' => 'contactMobile',
        'phone' => 'contactMobile',
        'mobilenumber' => 'contactMobile',
        'phonenumber' => 'contactMobile',
        'companyname' => 'name1En',
        'name' => 'name1En',
        'name1' => 'name1En',
        'firstname' => 'name1En',
        'proposedname' => 'name1En',
        'name2' => 'name2En',
        'secondname' => 'name2En',
        'language' => 'correspondenceLang',
        'url' => 'website'
    };

    private static String norm(String key) {
        return key == null ? '' : key.toLowerCase().replaceAll('[^a-z0-9]', '');
    }

    /**
     * Changes keyed by the form's field names. A key the form does not know is matched, ignoring case and punctuation,
     * to a field name, a field label or an everyday alias; keys that match nothing are passed on and reported as not saved.
     */
    @TestVisible
    private static Map<String, Object> canonical(Map<String, Object> changes) {
        Map<String, String> known = new Map<String, String>();
        for (String k : OnbApplicationService.SETUP_FIELDS.keySet()) {
            known.put(norm(k), k);
        }
        for (Onb_Field_Rule__mdt r : OnbConfig.fieldRulesByName().values()) {
            known.put(norm(r.Label__c), r.Field_Name__c);
        }
        for (String k : ALIASES.keySet()) {
            if (!known.containsKey(k)) {
                known.put(k, ALIASES.get(k));
            }
        }
        for (Onb_Field_Rule__mdt r : OnbConfig.fieldRulesByName().values()) {
            known.put(norm(r.Field_Name__c), r.Field_Name__c); // exact field names win over labels and aliases
        }
        Map<String, Object> out = new Map<String, Object>();
        for (String k : changes.keySet()) {
            String target = known.containsKey(norm(k)) ? known.get(norm(k)) : k;
            if (!out.containsKey(target) || target == k) {
                out.put(target, changes.get(k));
            }
        }
        return out;
    }

    private static String label(OnbApplicationService.FieldOutcome f) {
        return String.isBlank(f.label) ? f.field : f.label;
    }

    private static String shown(Object v) {
        if (v == null || String.isBlank(String.valueOf(v))) {
            return '(cleared)';
        }
        return v instanceof List<Object> ? String.join((List<Object>) v, ', ') : String.valueOf(v);
    }
}
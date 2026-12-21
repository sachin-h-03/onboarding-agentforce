/**
 * Agent action: buttons the applicant can click instead of typing an answer. Clicking sends the button's text as the
 * applicant's own message; typing always stays possible. Saves nothing.
 *
 * Where a button stands for something configured (a set-up option, a business activity), it is read from the
 * configuration here, so the model cannot invent, drop or reword a choice.
 */
public with sharing class OnbShowReplyOptionsAction {
    private static final Integer MAX_CHOICES = 8;
    private static final Integer MAX_ACTIVITIES = 5;
    private static final Integer MAX_LABEL = 80;
    private static final Set<String> STOP_WORDS = new Set<String>{
        'and', 'the', 'for', 'our', 'with', 'that', 'this', 'from', 'are', 'who', 'what', 'which', 'need', 'want', 'will', 'have',
        'business', 'company', 'activity', 'activities', 'service', 'services', 'manage', 'managing', 'provide', 'providing', 'make', 'making'
    };

    public class Request {
        @InvocableVariable(label='Kind' required=true
            description='confirm = Yes, save / Change something; setup = the options of a set-up question; activities = matching business activities; menu = what the applicant can do; next = what to do after a save; choices = your own short list')
        public String kind;
        @InvocableVariable(label='Question' description='For setup: the question key (entity, holders, facility or regulated). Empty = the next open question.')
        public String question;
        @InvocableVariable(label='Answers JSON' description='For setup: the set-up answers so far as a JSON object.')
        public String answersJson;
        @InvocableVariable(label='Text' description='For activities: keywords in English for the trade, e.g. film production, advertising, video. For choices: the choices, separated by |')
        public String text;
    }

    public class Result {
        @InvocableVariable(label='Success' description='True when there are buttons to show.')
        public Boolean success = false;
        @InvocableVariable(label='Message' description='What the buttons offer, for the agent.')
        public String message;
        @InvocableVariable(label='Card' description='The buttons. Always show this output to the applicant.')
        public OnbReplyOptionsCard card;
    }

    /** One button: label and description shown, say = the message sent when clicked. */
    private class Choice {
        String label;
        String description;
        String say;
        Boolean primary;
        Choice(String label, String description, String say) {
            this.label = label;
            this.description = String.isBlank(description) ? null : description;
            this.say = say;
            this.primary = false;
        }
    }

    @InvocableMethod(
        label='Show Reply Options'
        description='Shows the applicant buttons to click instead of typing: yes or change, the options of a set-up question, matching activities, or what to do next.'
        category='Onboarding'
    )
    public static List<Result> run(List<Request> requests) {
        List<Business_Activity__c> catalogue;
        List<Result> results = new List<Result>();
        for (Request req : requests) {
            Result res = new Result();
            results.add(res);
            try {
                String kind = req.kind == null ? '' : req.kind.trim().toLowerCase();
                List<Choice> choices;
                if (kind == 'confirm') {
                    choices = confirm();
                } else if (kind == 'setup') {
                    choices = setup(req);
                } else if (kind == 'activities') {
                    catalogue = catalogue == null ? catalogue() : catalogue;
                    choices = activities(req.text, catalogue);
                } else if (kind == 'menu') {
                    choices = menu();
                } else if (kind == 'next') {
                    choices = next();
                } else {
                    kind = 'choices';
                    choices = own(req.text);
                }
                if (choices.isEmpty()) {
                    res.message = kind == 'activities'
                        ? 'No activity in the list matches. Ask the applicant to describe it differently or to browse the list in the portal.'
                        : 'There is nothing to choose from. Ask the question in words.';
                    continue;
                }
                List<String> labels = new List<String>();
                for (Choice c : choices) {
                    labels.add(c.label);
                }
                res.card = new OnbReplyOptionsCard(JSON.serialize(new Map<String, Object>{
                    'id' => EncodingUtil.convertToHex(Crypto.generateAesKey(128)).left(16),
                    'at' => System.now().getTime(),
                    'kind' => kind,
                    'options' => choices
                }, true));
                res.success = true;
                res.message = 'Buttons: ' + String.join(labels, ' | ');
            } catch (OnbException e) {
                res.message = e.getMessage();
            }
        }
        return results;
    }

    private static List<Choice> confirm() {
        Choice yes = new Choice('Yes, save', null, 'Yes, save');
        yes.primary = true;
        return new List<Choice>{ yes, new Choice('Change something', null, 'I want to change something') };
    }

    private static List<Choice> menu() {
        return new List<Choice>{
            new Choice('Start an application', 'Choose a company type and begin', 'I want to start an application'),
            new Choice('What\'s missing?', 'Check my application', 'What is missing on my application?'),
            new Choice('Returned items', 'See what the Authority sent back', 'Show me the items the Authority returned')
        };
    }

    private static List<Choice> next() {
        return new List<Choice>{
            new Choice('What\'s missing?', null, 'What is missing on my application?'),
            new Choice('Add more details', null, 'I want to add more details')
        };
    }

    private static List<Choice> setup(Request req) {
        String key = req.question == null ? '' : req.question.trim().toLowerCase();
        if (key == '') {
            OnbSetupService.Recommendation rec = OnbSetupService.evaluate(OnbActionSupport.stringMap(req.answersJson));
            if (rec.missingQuestions.isEmpty()) {
                throw new OnbException('All set-up questions are answered.');
            }
            key = rec.missingQuestions[0].key;
        }
        List<Choice> out = new List<Choice>();
        for (Onb_Driver__mdt d : OnbConfig.drivers()) {
            if (d.Driver_Key__c != key) {
                continue;
            }
            for (Onb_Option__mdt o : OnbConfig.options(OnbConfig.driverList(key))) {
                String label = OnbConfig.optionLabel(o);
                // a bare "No" says nothing on its own in the conversation
                out.add(new Choice(label, o.Description__c, label.length() <= 3 ? d.Title__c + ' ' + label : label));
            }
        }
        if (out.isEmpty()) {
            throw new OnbException('Unknown set-up question "' + key + '". Use entity, holders, facility or regulated.');
        }
        return out;
    }

    /** The public activity catalogue; a portal applicant has no object access to it (see OnbActivityService). */
    private static List<Business_Activity__c> catalogue() {
        if (OnbAccess.actsAsPortalUser()) {
            return [SELECT Name, Category__c, Description__c FROM Business_Activity__c WHERE Active__c = TRUE WITH SYSTEM_MODE ORDER BY Name LIMIT 2000];
        }
        return [SELECT Name, Category__c, Description__c FROM Business_Activity__c WHERE Active__c = TRUE WITH USER_MODE ORDER BY Name LIMIT 2000];
    }

    /**
     * The closest activities. A word found in the name counts most, then the category, then the description; a word that
     * many activities share ("media", "content") counts less than one that few do ("film").
     */
    private static List<Choice> activities(String text, List<Business_Activity__c> catalogue) {
        Set<String> words = new Set<String>();
        for (String w : (text == null ? '' : text.left(500).toLowerCase()).split('[^\\p{L}\\p{N}]+')) {
            if (w.length() > 2 && !STOP_WORDS.contains(w)) {
                words.add(stem(w));
            }
        }
        Map<Id, Decimal> scores = new Map<Id, Decimal>();
        for (String w : words) {
            Map<Id, Decimal> found = new Map<Id, Decimal>();
            for (Business_Activity__c b : catalogue) {
                Decimal weight = has(b.Name, w) ? 5 : (has(b.Category__c, w) ? 2 : (has(b.Description__c, w) ? 1 : 0));
                if (weight > 0) {
                    found.put(b.Id, weight);
                }
            }
            for (Id k : found.keySet()) {
                scores.put(k, (scores.containsKey(k) ? scores.get(k) : 0) + found.get(k) / found.size());
            }
        }
        List<Business_Activity__c> left = new List<Business_Activity__c>(catalogue);
        List<Choice> out = new List<Choice>();
        while (out.size() < MAX_ACTIVITIES) {
            Integer best = -1;
            for (Integer i = 0; i < left.size(); i++) {
                if (scores.containsKey(left[i].Id) && (best < 0 || scores.get(left[i].Id) > scores.get(left[best].Id))) {
                    best = i;
                }
            }
            if (best < 0) {
                break;
            }
            Business_Activity__c b = left.remove(best);
            out.add(new Choice(b.Name, b.Description__c == null ? b.Category__c : b.Description__c.abbreviate(120), 'Add the activity ' + b.Name));
        }
        return out;
    }

    /** films -> film, producing / production -> produc */
    private static String stem(String w) {
        for (String ending : new List<String>{ 'tions', 'tion', 'ings', 'ing', 'es', 's' }) {
            if (w.endsWith(ending) && w.length() - ending.length() >= 4) {
                return w.left(w.length() - ending.length());
            }
        }
        return w;
    }

    /** True when a word of the text starts with the stem. */
    private static Boolean has(String text, String stem) {
        return text != null && (' ' + text.toLowerCase().replaceAll('[^\\p{L}\\p{N}]+', ' ')).contains(' ' + stem);
    }

    private static List<Choice> own(String text) {
        List<Choice> out = new List<Choice>();
        Set<String> seen = new Set<String>();
        for (String raw : (text == null ? '' : text).split('[|\\n]')) {
            String label = raw.trim().abbreviate(MAX_LABEL);
            if (label != '' && out.size() < MAX_CHOICES && seen.add(label.toLowerCase())) {
                out.add(new Choice(label, null, label));
            }
        }
        return out;
    }
}
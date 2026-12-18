/**
 * Validates one form answer against its field rule before it is saved, and normalises it
 * (an option label becomes its code, "yes" becomes true for a checkbox, and so on).
 */
public with sharing class OnbFieldValidator {
    private static final Pattern EMAIL = Pattern.compile('^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$');
    private static final Pattern URL_LIKE = Pattern.compile('^(https?://)?[^\\s/$.?#]+\\.[^\\s]+$');
    private static final Pattern PHONE = Pattern.compile('^\\+?[0-9 ]{6,20}$');
    private static final Pattern ISO_DATE = Pattern.compile('^\\d{4}-\\d{2}-\\d{2}$');

    public class FieldCheck {
        public String error;
        public Object value;
    }

    public static FieldCheck check(Onb_Field_Rule__mdt rule, Object raw) {
        FieldCheck c = new FieldCheck();
        if (rule == null) {
            return c;
        }
        if (OnbRules.isBlank(raw)) {
            if (rule.Required__c) {
                c.error = rule.Label__c + ' is required and cannot be cleared.';
            }
            return c;
        }
        String s = String.valueOf(raw).trim();
        String fieldType = rule.Field_Type__c;

        List<Onb_Option__mdt> opts = String.isBlank(rule.Options_List__c) ? new List<Onb_Option__mdt>() : OnbConfig.options(rule.Options_List__c);
        if (!opts.isEmpty() && fieldType != 'checkboxes') {
            // dependent lists (building by zone) hold every parent's options: the value must be one of them
            String v = OnbConfig.optionValue(opts, s);
            if (v == null) {
                c.error = '"' + s + '" is not one of the options for ' + rule.Label__c + '.';
            } else {
                c.value = v;
            }
            return c;
        }

        if (fieldType == 'checkbox') {
            Set<String> yes = new Set<String>{ 'true', 'yes', 'y', '1' };
            Set<String> no = new Set<String>{ 'false', 'no', 'n', '0' };
            if (yes.contains(s.toLowerCase())) {
                c.value = true;
            } else if (no.contains(s.toLowerCase())) {
                c.value = false;
            } else {
                c.error = rule.Label__c + ' must be yes or no.';
            }
        } else if (fieldType == 'email') {
            c.error = EMAIL.matcher(s).matches() ? null : 'Enter a valid email address for ' + rule.Label__c + '.';
            c.value = s;
        } else if (fieldType == 'url') {
            c.error = URL_LIKE.matcher(s).matches() ? null : 'Enter a valid web address for ' + rule.Label__c + '.';
            c.value = s;
        } else if (fieldType == 'phone') {
            c.error = PHONE.matcher(s).matches() ? null : 'Enter a valid phone number for ' + rule.Label__c + '.';
            c.value = s.replace(' ', '');
        } else if (fieldType == 'number') {
            try {
                c.value = Decimal.valueOf(s);
            } catch (TypeException e) {
                c.error = rule.Label__c + ' must be a number.';
            }
        } else if (fieldType == 'date') {
            c.value = s;
            if (!ISO_DATE.matcher(s).matches()) {
                c.error = rule.Label__c + ' must be a date in the form YYYY-MM-DD.';
            } else {
                try {
                    Date.valueOf(s);
                } catch (TypeException e) {
                    c.error = rule.Label__c + ' is not a valid date.';
                }
            }
        } else {
            Integer max = fieldType == 'textarea' ? 2000 : 255;
            c.error = s.length() > max ? rule.Label__c + ' can be at most ' + max + ' characters.' : null;
            c.value = s;
        }
        return c;
    }
}

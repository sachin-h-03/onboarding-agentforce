/**
 * Evaluates the journey conditions ported from onbServiceConfig (see scripts/onb/generate-config-metadata.mjs).
 *
 *  when   : JSON array of condition objects. Every key of every object must equal one of its listed values.
 *           Keys are driving-question answers (entity, holders, facility, regulated) or form field values.
 *  showIf : { "field": "x", "equals": value | [values] }
 *
 * Comparison is case-sensitive, as in the portal (codes such as "fzllc" are lower case).
 */
public inherited sharing class OnbRules {
    public enum Outcome {
        YES,
        NO,
        UNKNOWN
    }

    /** True only when every condition is met. A missing value counts as not met. */
    public static Boolean matches(String whenJson, Map<String, Object> ctx) {
        return evaluate(whenJson, ctx) == Outcome.YES;
    }

    /** YES or NO when the answer is known; UNKNOWN when a value the condition needs is still missing. */
    public static Outcome evaluate(String whenJson, Map<String, Object> ctx) {
        if (String.isBlank(whenJson)) {
            return Outcome.YES;
        }
        Outcome result = Outcome.YES;
        for (Object c : asList(JSON.deserializeUntyped(whenJson))) {
            Map<String, Object> cond = (Map<String, Object>) c;
            for (String key : cond.keySet()) {
                String actual = text(ctx.get(key));
                if (actual == null) {
                    result = Outcome.UNKNOWN;
                } else if (!contains(asList(cond.get(key)), actual)) {
                    return Outcome.NO;
                }
            }
        }
        return result;
    }

    /** Field-level visibility (showIf). A field without a showIf is always shown. */
    public static Boolean shown(String showIfJson, Map<String, Object> ctx) {
        if (String.isBlank(showIfJson)) {
            return true;
        }
        Map<String, Object> s = (Map<String, Object>) JSON.deserializeUntyped(showIfJson);
        String actual = text(ctx.get((String) s.get('field')));
        return actual != null && contains(asList(s.get('equals')), actual);
    }

    public static Boolean isBlank(Object v) {
        if (v == null) {
            return true;
        }
        if (v instanceof String) {
            return String.isBlank((String) v);
        }
        if (v instanceof List<Object>) {
            return ((List<Object>) v).isEmpty();
        }
        return false;
    }

    public static Boolean isTrue(Object v) {
        return v != null && 'true'.equalsIgnoreCase(String.valueOf(v));
    }

    public static String text(Object v) {
        if (v == null) {
            return null;
        }
        String s = String.valueOf(v);
        return String.isBlank(s) ? null : s;
    }

    private static List<Object> asList(Object v) {
        return v instanceof List<Object> ? (List<Object>) v : new List<Object>{ v };
    }

    private static Boolean contains(List<Object> allowed, String actual) {
        for (Object a : allowed) {
            if (String.valueOf(a).equals(actual)) {
                return true;
            }
        }
        return false;
    }
}

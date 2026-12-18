/**
 * Writes for the onboarding services, after OnbAccess has approved the caller for the records.
 *
 * Checks the running user's object and field permissions first and refuses the whole write if any field would be
 * dropped. The write itself runs without sharing, because the agent user owns no applicant records; record access
 * was already decided by OnbAccess.
 */
public without sharing class OnbDml {
    public static void insertChecked(List<SObject> rows) {
        if (rows.isEmpty()) {
            return;
        }
        if (!OnbAccess.actsAsPortalUser()) { // a portal applicant writes like the portal form does (OnbAccess.actsAsPortalUser)
            assertNothingRemoved(Security.stripInaccessible(AccessType.CREATABLE, rows));
        }
        insert rows;
    }

    public static void updateChecked(List<SObject> rows) {
        if (rows.isEmpty()) {
            return;
        }
        if (!OnbAccess.actsAsPortalUser()) {
            assertNothingRemoved(Security.stripInaccessible(AccessType.UPDATABLE, rows));
        }
        update rows;
    }

    public static void deleteChecked(List<SObject> rows) {
        if (rows.isEmpty()) {
            return;
        }
        if (!OnbAccess.actsAsPortalUser() && !rows[0].getSObjectType().getDescribe().isDeletable()) {
            throw new OnbException('Missing permission to save: ' + rows[0].getSObjectType() + ' (delete)');
        }
        delete rows;
    }

    private static void assertNothingRemoved(SObjectAccessDecision d) {
        Map<String, Set<String>> removed = d.getRemovedFields();
        if (!removed.isEmpty()) {
            List<String> parts = new List<String>();
            for (String obj : removed.keySet()) {
                parts.add(obj + ' (' + String.join(new List<String>(removed.get(obj)), ', ') + ')');
            }
            throw new OnbException('Missing permission to save: ' + String.join(parts, '; '));
        }
    }
}

/**
 * AI help for signed-in applicants in the portal.
 *
 *  P4  submitForReading / getReadResult - the applicant uploads a passport or a Stage 2 document; the file is kept on
 *      the application (ContentVersion linked to the Service Request) with an Application_Document__c, and a
 *      DocumentUploaded event has it read in the background (OnbAiJob -> OnbDocumentReader). The portal polls for the
 *      result and fills in the form; the applicant confirms every value.
 *  P6  explainReturnItem - the plain-language explanation of a returned item, written when the officer returned it
 *      (or on first request for another language).
 *
 * Applicants never call the model: the background job does, as an internal user. Runs without sharing like
 * OnbPortalController; access is decided by OnbAccess (the applicant, or a party with portal access).
 */
public without sharing class OnbPortalAiController {
    @TestVisible
    private static final Integer MAX_BASE64 = 4200000; // ~3 MB file: the portal shrinks photos before sending
    @TestVisible
    private static Id testNetworkId;
    private static final Set<String> FILE_TYPES = new Set<String>{ 'jpg', 'jpeg', 'png', 'pdf' };

    public class ReadResult {
        @AuraEnabled public String documentId;
        @AuraEnabled public String status; // Uploaded (still reading) | Extracted
        @AuraEnabled public Boolean done = false;
        @AuraEnabled public String resultJson; // OnbDocumentReader result
    }

    public class Explanation {
        @AuraEnabled public String status; // ready | pending | unavailable
        @AuraEnabled public String summary;
        @AuraEnabled public List<String> steps = new List<String>();
        @AuraEnabled public String message;
    }

    /* ------------------------------------------------------------------ P4: read a document */

    /**
     * Keeps the file on the application and has it read. Returns the Application_Document__c id to poll.
     * @param kind          passport | lease | flexiAgreement | parentLicence | goodStanding | corpDocs
     * @param expectedName  passport: the owner's name typed so far (compared with the passport), else blank
     */
    @AuraEnabled
    public static String submitForReading(Id requestId, String kind, String fileName, String base64Data, String expectedName) {
        Id contactId = checkAccess(requestId);
        OnbDocumentReader.Profile p = OnbDocumentReader.PROFILES.get(kind);
        if (p == null) {
            throw new AuraHandledException('This kind of document cannot be read automatically.');
        }
        String ext = String.isBlank(fileName) ? '' : fileName.substringAfterLast('.').toLowerCase();
        if (!FILE_TYPES.contains(ext)) {
            throw new AuraHandledException('Upload a PDF, JPG or PNG file.');
        }
        if (String.isBlank(base64Data) || base64Data.length() > MAX_BASE64) {
            throw new AuraHandledException('The file is too large to read automatically. Upload a photo or a scan under 3 MB.');
        }
        Blob body;
        try {
            body = EncodingUtil.base64Decode(base64Data);
        } catch (Exception e) {
            throw new AuraHandledException('The file could not be read.');
        }
        String safeName = fileName.replaceAll('[\\\\/:*?"<>|]', '_').left(200);

        ContentVersion cv = new ContentVersion(
            Title = (p.label + ' - ' + safeName.substringBeforeLast('.')).left(255),
            PathOnClient = safeName,
            VersionData = body,
            FirstPublishLocationId = requestId
        );
        Id networkId = Test.isRunningTest() && testNetworkId != null ? testNetworkId : Network.getNetworkId();
        if (networkId != null) {
            cv.NetworkId = networkId; // a portal user's file belongs to the site
        }
        Database.insert(cv, AccessLevel.SYSTEM_MODE);
        Id cdId = [SELECT ContentDocumentId FROM ContentVersion WHERE Id = :cv.Id WITH SYSTEM_MODE].ContentDocumentId;

        Application_Document__c doc = new Application_Document__c(
            Service_Request__c = requestId,
            Requirement_Key__c = kind,
            Document_Label__c = (p.label + ' · ' + safeName).left(255),
            Stage__c = kind == 'passport' ? 1 : 2,
            Status__c = OnbDocumentReader.STATUS_UPLOADED,
            Extracted_Json__c = JSON.serialize(new Map<String, Object>{
                'kind' => kind,
                'label' => p.label,
                'fileName' => safeName,
                'contentDocumentId' => cdId,
                'expectedName' => String.isBlank(expectedName) ? null : expectedName.left(120)
            })
        );
        Database.insert(doc, AccessLevel.SYSTEM_MODE);
        OnbAiEvents.publish(requestId, OnbAiEvents.DOCUMENT_UPLOADED, doc.Id);
        OnbAuditService.save(new List<Agent_Action_Audit__c>{
            OnbAuditService.entry('PortalUploadForReading', requestId, contactId, null, 'Success', (p.label + ': ' + safeName).left(255))
        });
        return doc.Id;
    }

    /** The reading result of an uploaded document: done once the background job has read it (or failed to). */
    @AuraEnabled
    public static ReadResult getReadResult(Id documentId) {
        List<Application_Document__c> docs = [
            SELECT Id, Service_Request__c, Status__c, Extracted_Json__c
            FROM Application_Document__c
            WHERE Id = :documentId
            WITH SYSTEM_MODE
        ];
        if (docs.isEmpty()) {
            throw new AuraHandledException(OnbAccess.NOT_FOUND);
        }
        checkAccess(docs[0].Service_Request__c);
        ReadResult r = new ReadResult();
        r.documentId = docs[0].Id;
        r.status = docs[0].Status__c;
        Map<String, Object> res = OnbAi.obj(OnbDocumentReader.parseQuietly(docs[0].Extracted_Json__c));
        r.done = docs[0].Status__c != OnbDocumentReader.STATUS_UPLOADED || res.get('error') != null;
        r.resultJson = r.done ? docs[0].Extracted_Json__c : null;
        return r;
    }

    /* ------------------------------------------------------------------ P6: explain a returned item */

    /**
     * The explanation of a returned item in the language. When there is none yet and request is true, one is asked for
     * (status pending): call again with request false to poll.
     */
    @AuraEnabled
    public static Explanation explainReturnItem(Id requestId, String itemKey, String lang, Boolean request) {
        Id contactId = checkAccess(requestId);
        lang = OnbReturnExplainer.LANGS.contains(lang) ? lang : 'en';
        Explanation out = new Explanation();
        List<Review_Item__c> items = [
            SELECT Id, Ai_Explanation__c
            FROM Review_Item__c
            WHERE Review_Round__r.Service_Request__c = :requestId AND Item_Key__c = :itemKey
            WITH SYSTEM_MODE
            ORDER BY Review_Round__r.Round_No__c DESC, CreatedDate DESC
            LIMIT 1
        ];
        if (items.isEmpty()) {
            out.status = 'unavailable';
            out.message = 'An explanation is not available for this item.';
            return out;
        }
        Map<String, Object> e = OnbAi.obj(OnbAi.obj(OnbDocumentReader.parseQuietly(items[0].Ai_Explanation__c)).get(lang));
        if (!e.isEmpty()) {
            out.status = 'ready';
            out.summary = OnbAi.text(e.get('summary'));
            out.steps = OnbAi.texts(e.get('steps'));
            return out;
        }
        out.status = 'pending';
        if (request == true) {
            OnbAiEvents.publish(requestId, OnbAiEvents.EXPLAIN_REQUESTED, items[0].Id + '|' + lang);
            OnbAuditService.save(new List<Agent_Action_Audit__c>{
                OnbAuditService.entry('PortalExplainReturnItem', requestId, contactId, null, 'Success', ('Explanation requested for item ' + itemKey + ' (' + lang + ')').left(255))
            });
        }
        return out;
    }

    /* ------------------------------------------------------------------ helpers */

    private static Id checkAccess(Id requestId) {
        Id contactId = OnbAccess.currentUserContactId();
        if (contactId == null || requestId == null
            || !OnbAccess.accessiblePairs(new Set<Id>{ contactId }, new Set<Id>{ requestId }).contains(OnbAccess.key(contactId, requestId))) {
            throw new AuraHandledException(OnbAccess.NOT_FOUND);
        }
        return contactId;
    }
}

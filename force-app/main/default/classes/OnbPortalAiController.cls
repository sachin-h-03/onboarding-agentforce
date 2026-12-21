/**
 * AI help for signed-in applicants in the portal.
 *
 *  P4  submitForReading / getReadResult - the applicant uploads a passport or a Stage 2 document; the file is kept on
 *      the application (ContentVersion linked to the Service Request) with an Application_Document__c, and a
 *      DocumentUploaded event has it read in the background (OnbAiJob -> OnbDocumentReader). The portal polls for the
 *      result and fills in the form; the applicant confirms every value.
 *  Bulk upload  submitForSorting / getUnfiledDocuments / fileDocument / discardDocument - Stage 2: all files at once; each
 *      is recognised and read (OnbDocumentSorter), then filed under a document the application needs, by the portal when
 *      the match is clear and by the applicant when it is not.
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
    private static final Integer MAX_UNFILED = 20;
    private static final Set<String> FILE_TYPES = new Set<String>{ 'jpg', 'jpeg', 'png', 'pdf' };

    public class ReadResult {
        @AuraEnabled public String documentId;
        @AuraEnabled public String status; // Uploaded (still reading) | Extracted
        @AuraEnabled public Boolean done = false;
        @AuraEnabled public String fileName;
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
        return store(requestId, contactId, kind, p.label, kind == 'passport' ? 1 : 2, fileName, base64Data,
            new Map<String, Object>{ 'expectedName' => String.isBlank(expectedName) ? null : expectedName.left(120) });
    }

    /** Keeps the file on the request, adds its Application_Document__c and has it read. */
    private static Id store(Id requestId, Id contactId, String kind, String label, Integer stage, String fileName, String base64Data, Map<String, Object> extra) {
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
            Title = (label + ' - ' + safeName.substringBeforeLast('.')).left(255),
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

        Map<String, Object> meta = new Map<String, Object>{ 'kind' => kind, 'label' => label, 'fileName' => safeName, 'contentDocumentId' => cdId };
        meta.putAll(extra);
        Application_Document__c doc = new Application_Document__c(
            Service_Request__c = requestId,
            Requirement_Key__c = kind,
            Document_Label__c = (label + ' · ' + safeName).left(255),
            Stage__c = stage,
            Status__c = OnbDocumentReader.STATUS_UPLOADED,
            Extracted_Json__c = JSON.serialize(meta)
        );
        Database.insert(doc, AccessLevel.SYSTEM_MODE);
        OnbAiEvents.publish(requestId, OnbAiEvents.DOCUMENT_UPLOADED, doc.Id);
        OnbAuditService.save(new List<Agent_Action_Audit__c>{
            OnbAuditService.entry('PortalUploadForReading', requestId, contactId, null, 'Success', (label + ': ' + safeName).left(255))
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
        return shape(docs[0]);
    }

    private static ReadResult shape(Application_Document__c d) {
        ReadResult r = new ReadResult();
        r.documentId = d.Id;
        r.status = d.Status__c;
        Map<String, Object> res = OnbAi.obj(OnbDocumentReader.parseQuietly(d.Extracted_Json__c));
        r.fileName = OnbAi.text(res.get('fileName'));
        r.done = d.Status__c != OnbDocumentReader.STATUS_UPLOADED || res.get('error') != null;
        r.resultJson = r.done ? d.Extracted_Json__c : null;
        return r;
    }

    /* ------------------------------------------------------------------ bulk upload (Stage 2) */

    /** Keeps one of several files on the application and has it recognised and read. Returns the Application_Document__c id to poll. */
    @AuraEnabled
    public static String submitForSorting(Id requestId, String fileName, String base64Data) {
        Id contactId = checkAccess(requestId);
        openRequest(requestId);
        if ([SELECT COUNT() FROM Application_Document__c WHERE Service_Request__c = :requestId AND Requirement_Key__c = :OnbDocumentSorter.UNFILED WITH SYSTEM_MODE] >= MAX_UNFILED) {
            throw new AuraHandledException('Choose a document for the files already uploaded, or delete them, before adding more.');
        }
        return store(requestId, contactId, OnbDocumentSorter.UNFILED, 'Bulk upload', 2, fileName, base64Data, new Map<String, Object>{ 'bulk' => true });
    }

    /** Files uploaded in bulk that are not filed under a document yet (the applicant left the page, or must choose). */
    @AuraEnabled
    public static List<ReadResult> getUnfiledDocuments(Id requestId) {
        checkAccess(requestId);
        List<ReadResult> out = new List<ReadResult>();
        for (Application_Document__c d : [
            SELECT Id, Status__c, Extracted_Json__c
            FROM Application_Document__c
            WHERE Service_Request__c = :requestId AND Requirement_Key__c = :OnbDocumentSorter.UNFILED
            WITH SYSTEM_MODE
            ORDER BY CreatedDate
            LIMIT :MAX_UNFILED
        ]) {
            out.add(shape(d));
        }
        return out;
    }

    /**
     * Files a bulk upload under a document of this application. Filed as something else than it was recognised as, it is
     * read again as that document; poll getReadResult when the result is not done.
     */
    @AuraEnabled
    public static ReadResult fileDocument(Id documentId, String key) {
        Application_Document__c d = bulkDocument(documentId);
        Id contactId = checkAccess(d.Service_Request__c);
        OnbDocumentSorter.DocType t = OnbDocumentSorter.typesFor(openRequest(d.Service_Request__c)).get(key);
        if (t == null) {
            throw new AuraHandledException('This application does not need that document.');
        }
        if (d.Requirement_Key__c == key) {
            return shape(d);
        }
        Map<String, Object> meta = OnbAi.obj(OnbDocumentReader.parseQuietly(d.Extracted_Json__c));
        Boolean asRecognised = d.Status__c == OnbDocumentReader.STATUS_EXTRACTED && meta.get('sortedAs') == key && meta.get('kind') == key;
        Boolean read = !asRecognised && OnbDocumentReader.PROFILES.containsKey(key);
        if (!asRecognised) {
            for (String k : new List<String>{ 'fields', 'checks', 'issues', 'error', 'minConfidence', 'matchesExpected' }) {
                meta.remove(k);
            }
            meta.put('recognisedOnly', !read);
        }
        meta.put('kind', key);
        meta.put('label', t.label);
        d.Requirement_Key__c = key;
        d.Document_Label__c = (t.label + ' · ' + OnbAi.text(meta.get('fileName'))).left(255);
        d.Status__c = read ? OnbDocumentReader.STATUS_UPLOADED : OnbDocumentReader.STATUS_EXTRACTED;
        d.Extracted_Json__c = JSON.serialize(meta);
        Database.update(d, AccessLevel.SYSTEM_MODE);
        if (read) {
            OnbAiEvents.publish(d.Service_Request__c, OnbAiEvents.DOCUMENT_UPLOADED, d.Id);
        }
        OnbAuditService.save(new List<Agent_Action_Audit__c>{
            OnbAuditService.entry('PortalFileDocument', d.Service_Request__c, contactId, null, 'Success', d.Document_Label__c)
        });
        return shape(d);
    }

    /** Deletes a bulk upload the applicant does not want to use, with its file. Filed documents are not deleted here. */
    @AuraEnabled
    public static void discardDocument(Id documentId) {
        Application_Document__c d = bulkDocument(documentId);
        Id contactId = checkAccess(d.Service_Request__c);
        openRequest(d.Service_Request__c);
        if (d.Requirement_Key__c != OnbDocumentSorter.UNFILED) {
            throw new AuraHandledException('This file is in use. Remove it from its document instead.');
        }
        Map<String, Object> meta = OnbAi.obj(OnbDocumentReader.parseQuietly(d.Extracted_Json__c));
        Id cdId = OnbActionSupport.toId(OnbAi.text(meta.get('contentDocumentId')));
        Database.delete(d, AccessLevel.SYSTEM_MODE);
        if (cdId != null) {
            Database.delete([SELECT Id FROM ContentDocument WHERE Id = :cdId WITH SYSTEM_MODE], AccessLevel.SYSTEM_MODE);
        }
        OnbAuditService.save(new List<Agent_Action_Audit__c>{
            OnbAuditService.entry('PortalDiscardDocument', d.Service_Request__c, contactId, null, 'Success', ('Deleted: ' + OnbAi.text(meta.get('fileName'))).left(255))
        });
    }

    private static Application_Document__c bulkDocument(Id documentId) {
        List<Application_Document__c> docs = [
            SELECT Id, Service_Request__c, Requirement_Key__c, Document_Label__c, Status__c, Extracted_Json__c
            FROM Application_Document__c
            WHERE Id = :documentId
            WITH SYSTEM_MODE
            FOR UPDATE
        ];
        if (docs.isEmpty() || OnbAi.obj(OnbDocumentReader.parseQuietly(docs[0].Extracted_Json__c)).get('bulk') != true) {
            throw new AuraHandledException(OnbAccess.NOT_FOUND);
        }
        return docs[0];
    }

    /** The request, when the applicant may change its Stage 2 documents now. */
    private static Service_Request__c openRequest(Id requestId) {
        Service_Request__c r = [
            SELECT Id, Status__c, Stage__c, Application_Data__c, Journey_Snapshot__c, Entity_Type__c, Holders__c, Facility__c, Regulated__c
            FROM Service_Request__c
            WHERE Id = :requestId
            WITH SYSTEM_MODE
        ];
        if (r.Stage__c != 2 || !OnbPortalController.ANSWERS_OPEN.contains(r.Status__c)) {
            throw new AuraHandledException('Documents cannot be changed while the application is "' + r.Status__c + '".');
        }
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

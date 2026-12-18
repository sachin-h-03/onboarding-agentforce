trigger OnbServiceRequestTrigger on Service_Request__c(before insert, before update) {
    OnbRequestHeader.derive(Trigger.new);
}

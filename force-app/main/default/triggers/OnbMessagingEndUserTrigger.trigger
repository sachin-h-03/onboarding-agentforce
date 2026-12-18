trigger OnbMessagingEndUserTrigger on MessagingEndUser(before insert, before update) {
    OnbMessagingIdentity.linkContacts(Trigger.new);
}

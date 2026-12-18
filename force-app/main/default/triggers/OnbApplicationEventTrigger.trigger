/** AI work for application events (OnbAiEvents). Runs as the user in OnbApplicationEventTriggerConfig. */
trigger OnbApplicationEventTrigger on Application_Event__e(after insert) {
    OnbAiEvents.handle(Trigger.new);
}

/**
 * What the chat's reply buttons (c-onb-reply-options) show. Referenced by lightningTypes/onbReplyOptions/schema.json.
 * The whole card travels as one JSON string: nested shapes do not survive the Enhanced Chat boundary reliably.
 */
@JsonAccess(serializable='always' deserializable='always')
global class OnbReplyOptionsCard {
    @AuraEnabled
    global String cardJson;

    global OnbReplyOptionsCard() {
        this.cardJson = '';
    }

    global OnbReplyOptionsCard(String cardJson) {
        this.cardJson = cardJson;
    }
}

/* Seed data re-exported for the store (keeps onbStore's imports in one place) */
import { APP_ID, APP_SR, MOCK_TODAY, SCENARIOS, todayIso } from 'c/onbDummyData';
import { SERVICE, DIAL, onJourney } from 'c/onbServiceConfig';

/** The service's name, as the journey in use gives it */
export function serviceTitle() { return SERVICE.name; }
export const DIAL_CODES = [];
function dialCodes() { DIAL_CODES.splice(0, DIAL_CODES.length, ...DIAL.map((o) => o.v).sort((a, b) => b.length - a.length)); } // longest first
dialCodes();
onJourney(dialCodes);
export { APP_ID, APP_SR, MOCK_TODAY, SCENARIOS, todayIso };
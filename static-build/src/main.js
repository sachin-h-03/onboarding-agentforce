// Static build entry: the unchanged force-app components, on synthetic shadow as on the Aura site
import '@lwc/synthetic-shadow';
import { createElement } from 'lwc';
import Portal from 'c/customerOnboardingPortal';

const q = new URLSearchParams(window.location.search);
const el = createElement('c-customer-onboarding-portal', { is: Portal });
// Same public properties the Experience Builder page sets (override with ?scenario=… or ?hideSwitcher=1)
el.defaultScenario = q.get('default') || 'draft';
el.hideScenarioSwitcher = q.get('hideSwitcher') === '1';
document.getElementById('root').appendChild(el);

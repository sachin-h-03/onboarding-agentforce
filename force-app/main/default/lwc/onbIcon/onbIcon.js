import { LightningElement, api } from 'lwc';
import ICONS from 'c/onbIconData';

/**
 * c-onb-icon - the prototype's inline stroke icon (CMA.icon(name, cls)).
 * @api name  icon key, e.g. "check", "file-text" (unknown names fall back to "info", as in the prototype)
 * @api size  "sm" | "lg" | "" - maps to the prototype's .icon-sm / .icon-lg classes
 */
export default class OnbIcon extends LightningElement {
    @api name = 'info';
    @api size = '';

    get svgClass() {
        return 'icon' + (this.size ? ' icon-' + this.size : '');
    }

    get shapes() {
        const list = ICONS[this.name] || ICONS.info;
        return list.map((s, i) => ({
            ...s,
            key: this.name + '-' + i,
            isPath: s.t === 'path',
            isRect: s.t === 'rect'
        }));
    }
}
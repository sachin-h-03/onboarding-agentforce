import { LightningElement, api } from 'lwc';
import { fire } from 'c/onbUtils';

/**
 * c-onb-ownership-node - one card in the ownership chart and its owners (recursive).
 * @api node  view-model from c-onb-ownership (id, classes, tags, acts, kids[])
 * fires onbaction: own-select {id}, own-act {button, id}, own-drag {id}, own-dragend, own-drop {id}
 */
export default class OnbOwnershipNode extends LightningElement {
    @api node = {};
    over = false;

    get nodeCls() { return this.node.cls + (this.over && this.node.canDrop ? ' drop-ok' : ''); }
    handleSelect() { fire(this, 'own-select', { id: this.node.id }); }
    handleKey(e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fire(this, 'own-select', { id: this.node.id, focus: true }); } }
    handleAct(e) { e.stopPropagation(); fire(this, 'own-act', { button: e.currentTarget.dataset.act, id: this.node.id }); }
    handleDragStart(e) {
        if (this.node.draggable !== 'true') return;
        e.stopPropagation();
        try { e.dataTransfer.setData('text/plain', this.node.id); e.dataTransfer.effectAllowed = 'move'; } catch (err) { /* ignore */ }
        fire(this, 'own-drag', { id: this.node.id });
    }
    handleDragEnd() { fire(this, 'own-dragend'); }
    handleDragOver(e) {
        if (!this.node.canDrop) return;
        e.preventDefault(); e.stopPropagation();
        try { e.dataTransfer.dropEffect = 'move'; } catch (err) { /* ignore */ }
        this.over = true;
    }
    handleDragLeave() { this.over = false; }
    handleDrop(e) {
        if (!this.node.canDrop) return;
        e.preventDefault(); e.stopPropagation();
        this.over = false;
        fire(this, 'own-drop', { id: this.node.id });
    }
}
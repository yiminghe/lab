import Input from './Input.js';
import Selection from './Selection.js';
import { emptyText } from './constants.js';
import { isTextNode } from './utils.js';

const defaultDatasetMap = {
  string: ['string', 'true'],
  void: ['void', 'true'],
  inline: ['inline', 'true'],
  paragraph: ['paragraph', 'true'],
  selected: ['selected', 'true'],
};

function parsePath(str) {
  return str.split(',').map(Number);
}

export default class ContentEditable {
  constructor(props) {
    const { container, content, underLayer, topLayer, textArea } = props;

    this.props = props;
    this._suppressSelect = false;

    const datasetMap = (props.datasetMap =
      props.datasetMap || defaultDatasetMap);

    this.textArea = textArea;
    this.underLayer = underLayer;
    this.topLayer = topLayer;

    this.input = new Input({
      textArea,
      onCompositionUpdate: ({ value }) => {
        const selection = this.getModelSelection();
        if (selection && this.props.onCompositionUpdate) {
          this.props.onCompositionUpdate({ text: value, selection });
        }
      },
      onInsert: ({ value }) => {
        const selection = this.getModelSelection();
        if (selection && this.props.onInsert) {
          this.props.onInsert({ text: value, selection });
        }
      },
      onDeleteBackward: () => {
        const selection = this.getModelSelection();
        if (selection && this.props.onDeleteBackward) {
          this.props.onDeleteBackward({ selection });
        }
      },
      onSelectAll: () => {
        this.selectAll();
      },
      onArrow: (direction, shiftKey) => {
        this._handleArrow(direction, shiftKey);
      },
      onEnter: () => {
        const selection = this.getModelSelection();
        if (selection && this.props.onEnter) {
          this.props.onEnter({ selection });
        }
      },
      onDeleteForward: () => {
        const selection = this.getModelSelection();
        if (selection && this.props.onDeleteForward) {
          this.props.onDeleteForward({ selection });
        }
      },
    });

    this.selection = new Selection({
      container,
      underLayer,
      topLayer,
      content,
      datasetMap,
      textArea,
      onSelect: () => {
        if (!this._suppressSelect && this.props.onSelect) {
          const selection = this.getModelSelection();
          if (selection) {
            this.props.onSelect({ selection });
          }
        }
      },
    });
  }

  destroy() {
    this.input.destroy();
    this.selection.destroy();
  }

  // --- DOM path helpers (read directly from data-path attributes) ---

  _nodeToPath(node) {
    const str = node && node.dataset && node.dataset.path;
    return str ? parsePath(str) : null;
  }

  _pathToNode(path) {
    return this.props.content.querySelector(`[data-path="${path.join(',')}"]`);
  }

  // --- Selection restore (called after React render) ---

  restoreSelection(modelSel) {
    this._suppressSelect = true;
    try {
      const domSel = this._modelToDomSelection(modelSel);
      if (domSel) {
        this.textArea.focus({ preventScroll: true });
        this.selection.setSelection(domSel);
        this.selection.draw();
      }
    } finally {
      this._suppressSelect = false;
    }
  }

  // --- Model selection resolution ---

  getModelSelection() {
    const sel = this.selection.selection;
    if (!sel) return null;
    const anchor = this._resolvePoint(sel.anchorNode, sel.anchorOffset);
    const focus = this._resolvePoint(sel.focusNode, sel.focusOffset);
    if (!anchor || !focus) return null;
    return { anchor, focus };
  }

  _resolvePoint(node, offset) {
    if (isTextNode(node)) {
      // node is the text node inside <span data-string>
      const span = node.parentNode;
      const path = this._nodeToPath(span);
      if (!path) {
        // Possibly an untracked span (e.g. the trailing span inside an inline void)
        // Map to the start of the next sibling at the block level
        const voidParent = span.parentNode;
        const voidPath = this._nodeToPath(voidParent);
        if (voidPath && voidPath.length > 1) {
          const blockIdx = voidPath[0];
          const nextChildIdx = voidPath[1] + 1;
          const block = this.props.value[blockIdx];
          if (block.children && nextChildIdx < block.children.length) {
            const next = block.children[nextChildIdx];
            if ('text' in next)
              return { path: [blockIdx, nextChildIdx], offset: 0 };
            return { path: [blockIdx, nextChildIdx], offset: null };
          }
          return { path: [...voidPath, 0], offset: 0 };
        }
        return null;
      }
      const modelOffset = node.textContent === emptyText ? 0 : offset;
      return { path: [...path], offset: modelOffset };
    } else {
      // void selection: node is the parent, offset is child index
      const child = node.childNodes[offset];
      if (!child) return null;
      const path = this._nodeToPath(child);
      if (!path) return null;
      return { path: [...path], offset: null };
    }
  }

  _modelToDomSelection(modelSel) {
    const { anchor, focus } = modelSel;
    const anchorResult = this._resolveModelPoint(anchor);
    const focusResult = this._resolveModelPoint(focus);
    if (!anchorResult || !focusResult) return null;

    const sel = {
      anchorNode: anchorResult.node,
      anchorOffset: anchorResult.offset,
      focusNode: focusResult.node,
      focusOffset: focusResult.offset,
    };

    // For collapsed cursor, compute anchorRect for cursor positioning
    if (
      anchorResult.node === focusResult.node &&
      anchorResult.offset === focusResult.offset &&
      isTextNode(anchorResult.node)
    ) {
      const range = document.createRange();
      range.setStart(anchorResult.node, anchorResult.offset);
      range.setEnd(anchorResult.node, anchorResult.offset);
      const rects = range.getClientRects();
      if (rects.length) {
        sel.anchorRect = rects[0];
      }
    }

    return sel;
  }

  _resolveModelPoint(point) {
    const span = this._pathToNode(point.path);
    if (!span) return null;

    if (point.offset === null || point.offset === undefined) {
      // Void element: convert to (parentNode, childIndex)
      const parentNode = span.parentNode;
      const index = Array.from(parentNode.childNodes).indexOf(span);
      return { node: parentNode, offset: index };
    }
    // Text element: get the actual text node
    const textNode = span.firstChild;
    const domOffset = textNode.textContent === emptyText ? 0 : point.offset;
    return { node: textNode, offset: domOffset };
  }

  // --- Selection API ---

  selectAll() {
    const first = this._findFirstLeaf(this.props.value);
    const last = this._findLastLeaf(this.props.value);
    if (first && last) {
      this.setModelSelection({ anchor: first, focus: last });
    }
  }

  setModelSelection(modelSel) {
    const domSel = this._modelToDomSelection(modelSel);
    if (domSel) {
      this.selection.setSelection(domSel);
      this.selection.draw();
    }
  }

  _findFirstLeaf(elements, basePath = []) {
    for (let i = 0; i < elements.length; i++) {
      const el = elements[i];
      const path = [...basePath, i];
      if ('text' in el) return { path, offset: 0 };
      if (el.children) {
        const result = this._findFirstLeaf(el.children, path);
        if (result) return result;
      }
      return { path, offset: null };
    }
    return null;
  }

  _findLastLeaf(elements, basePath = []) {
    for (let i = elements.length - 1; i >= 0; i--) {
      const el = elements[i];
      const path = [...basePath, i];
      if ('text' in el) return { path, offset: el.text.length };
      if (el.children) {
        const result = this._findLastLeaf(el.children, path);
        if (result) return result;
      }
      return { path, offset: null };
    }
    return null;
  }

  // --- Navigation ---

  _handleArrow(direction, shiftKey) {
    const sel = this.getModelSelection();
    if (!sel) return;

    let newSel;
    if (direction === 'left' || direction === 'right') {
      newSel = this._handleHorizontalArrow(sel, direction, shiftKey);
    } else {
      newSel = this._handleVerticalArrow(sel, direction, shiftKey);
    }

    if (newSel) {
      this.setModelSelection(newSel);
    }
  }

  _handleHorizontalArrow(sel, direction, shiftKey) {
    const isLeft = direction === 'left';
    const collapsed = this._isModelCollapsed(sel);

    if (!shiftKey && !collapsed) {
      // Collapse to the appropriate end
      const point = isLeft
        ? this._leftmostPoint(sel)
        : this._rightmostPoint(sel);
      return { anchor: point, focus: point };
    }

    const focus = shiftKey ? sel.focus : sel.anchor;
    const newPoint = isLeft ? this._prevPoint(focus) : this._nextPoint(focus);
    if (!newPoint) return null;

    if (shiftKey) {
      return { anchor: sel.anchor, focus: newPoint };
    }
    return { anchor: newPoint, focus: newPoint };
  }

  _handleVerticalArrow(sel, direction, shiftKey) {
    const rect = this._getFocusRect();
    if (!rect) return null;

    const lineRect = this._getLineRect(rect);
    const clientX = rect.left;
    const clientY = direction === 'up' ? lineRect.top - 1 : lineRect.bottom + 1;

    const cursorPos = this.selection.findCursorPosition({ clientX, clientY });

    let newPoint;
    if (cursorPos.selection) {
      const voidEl = cursorPos.selection.element;
      const path = this._nodeToPath(voidEl);
      if (!path) return null;
      newPoint = { path: [...path], offset: null };
    } else if (cursorPos.offsetNode) {
      newPoint = this._resolvePoint(cursorPos.offsetNode, cursorPos.offset);
    }

    if (!newPoint) return null;
    if (shiftKey) {
      return { anchor: sel.anchor, focus: newPoint };
    }
    return { anchor: newPoint, focus: newPoint };
  }

  // Compute the full visual line rect (accounts for tall inline images)
  _getLineRect(focusRect) {
    const sel = this.selection.selection;
    if (!sel) return focusRect;

    // Walk up from focus node to the paragraph block
    const { focusNode } = sel;
    let el = isTextNode(focusNode) ? focusNode.parentNode : focusNode;
    while (el && !(el.dataset && el.dataset.paragraph)) {
      if (el === this.props.content) break;
      el = el.parentNode;
    }
    if (!el || !el.querySelectorAll) return focusRect;

    // Collect rects from all inline elements in the paragraph
    const inlineEls = el.querySelectorAll('[data-string], [data-void]');
    let lineTop = focusRect.top;
    let lineBottom = focusRect.bottom;

    for (const child of inlineEls) {
      for (const r of child.getClientRects()) {
        // Same visual line: overlaps vertically with the cursor's range
        if (r.bottom > lineTop && r.top < lineBottom) {
          lineTop = Math.min(lineTop, r.top);
          lineBottom = Math.max(lineBottom, r.bottom);
        }
      }
    }

    return {
      top: lineTop,
      bottom: lineBottom,
      left: focusRect.left,
      height: lineBottom - lineTop,
    };
  }

  _getFocusRect() {
    const sel = this.selection.selection;
    if (!sel) return null;

    // Collapsed cursor has anchorRect
    if (sel.anchorRect && this.selection.isCollapsed()) return sel.anchorRect;

    // Compute from focus point
    const { focusNode, focusOffset } = sel;
    if (isTextNode(focusNode)) {
      const range = document.createRange();
      const off = Math.min(focusOffset, focusNode.textContent.length);
      range.setStart(focusNode, off);
      range.setEnd(focusNode, off);
      const rects = range.getClientRects();
      if (rects.length) return rects[0];
    }

    // Void: get the child element's rect
    const child = focusNode.childNodes && focusNode.childNodes[focusOffset];
    if (child) return child.getBoundingClientRect();

    return null;
  }

  _prevPoint(point) {
    if (point.offset === null) return this._prevLeafEnd(point.path);
    if (point.offset > 0) {
      return { path: [...point.path], offset: point.offset - 1 };
    }
    return this._prevLeafEnd(point.path);
  }

  _nextPoint(point) {
    if (point.offset === null) return this._nextLeafStart(point.path);
    const node = this._getValueAtPath(point.path);
    if (node && 'text' in node && point.offset < node.text.length) {
      return { path: [...point.path], offset: point.offset + 1 };
    }
    return this._nextLeafStart(point.path);
  }

  _prevLeafEnd(path) {
    const blockIdx = path[0];
    // Inside inline void children ([block, void, 0]) -> go to prev sibling at block level
    if (path.length > 2) {
      const childIdx = path[1];
      if (childIdx > 0) {
        const prev = this.props.value[blockIdx].children[childIdx - 1];
        if ('text' in prev) {
          return { path: [blockIdx, childIdx - 1], offset: prev.text.length };
        }
        return { path: [blockIdx, childIdx - 1], offset: null };
      }
      return this._lastPointInBlock(blockIdx - 1);
    }
    if (path.length === 1) {
      return this._lastPointInBlock(blockIdx - 1);
    }
    const childIdx = path[1];
    if (childIdx > 0) {
      const prev = this.props.value[blockIdx].children[childIdx - 1];
      if ('text' in prev) {
        return { path: [blockIdx, childIdx - 1], offset: prev.text.length };
      }
      return { path: [blockIdx, childIdx - 1], offset: null };
    }
    return this._lastPointInBlock(blockIdx - 1);
  }

  _nextLeafStart(path) {
    const blockIdx = path[0];
    const block = this.props.value[blockIdx];
    if (path.length > 2) {
      const childIdx = path[1];
      const nextIdx = childIdx + 1;
      if (block.children && nextIdx < block.children.length) {
        const next = block.children[nextIdx];
        if ('text' in next) return { path: [blockIdx, nextIdx], offset: 0 };
        return { path: [blockIdx, nextIdx], offset: null };
      }
      return this._firstPointInBlockAt(blockIdx + 1);
    }
    if (path.length === 1) {
      return this._firstPointInBlockAt(blockIdx + 1);
    }
    const childIdx = path[1];
    const nextIdx = childIdx + 1;
    if (block.children && nextIdx < block.children.length) {
      const next = block.children[nextIdx];
      if ('text' in next) return { path: [blockIdx, nextIdx], offset: 0 };
      return { path: [blockIdx, nextIdx], offset: null };
    }
    return this._firstPointInBlockAt(blockIdx + 1);
  }

  _firstPointInBlockAt(blockIdx) {
    if (blockIdx < 0 || blockIdx >= this.props.value.length) return null;
    const block = this.props.value[blockIdx];
    if (block.children && block.children.length > 0) {
      const first = block.children[0];
      if ('text' in first) return { path: [blockIdx, 0], offset: 0 };
      return { path: [blockIdx, 0], offset: null };
    }
    return { path: [blockIdx], offset: null };
  }

  _lastPointInBlock(blockIdx) {
    if (blockIdx < 0 || blockIdx >= this.props.value.length) return null;
    const block = this.props.value[blockIdx];
    if (block.children && block.children.length > 0) {
      const lastIdx = block.children.length - 1;
      const last = block.children[lastIdx];
      if ('text' in last) {
        return { path: [blockIdx, lastIdx], offset: last.text.length };
      }
      return { path: [blockIdx, lastIdx], offset: null };
    }
    return { path: [blockIdx], offset: null };
  }

  _leftmostPoint(sel) {
    const { anchor, focus } = sel;
    const cmp = this._comparePaths(anchor.path, focus.path);
    if (cmp < 0) return anchor;
    if (cmp > 0) return focus;
    if (anchor.offset === null || focus.offset === null) return anchor;
    return anchor.offset <= focus.offset ? anchor : focus;
  }

  _rightmostPoint(sel) {
    const { anchor, focus } = sel;
    const cmp = this._comparePaths(anchor.path, focus.path);
    if (cmp > 0) return anchor;
    if (cmp < 0) return focus;
    if (anchor.offset === null || focus.offset === null) return anchor;
    return anchor.offset >= focus.offset ? anchor : focus;
  }

  _isModelCollapsed(sel) {
    const { anchor, focus } = sel;
    if (anchor.path.length !== focus.path.length) return false;
    for (let i = 0; i < anchor.path.length; i++) {
      if (anchor.path[i] !== focus.path[i]) return false;
    }
    return anchor.offset === focus.offset;
  }

  _comparePaths(a, b) {
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      if (a[i] < b[i]) return -1;
      if (a[i] > b[i]) return 1;
    }
    return a.length - b.length;
  }

  _getValueAtPath(path) {
    if (!path || path.length === 0) return null;
    let current = this.props.value[path[0]];
    for (let i = 1; i < path.length; i++) {
      if (!current || !current.children) return null;
      current = current.children[path[i]];
    }
    return current;
  }
}

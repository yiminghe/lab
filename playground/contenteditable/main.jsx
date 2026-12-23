import ContentEditable from './ContentEditable.js';
import { emptyText, textAreaStyle } from './constants.js';

const { useState, useRef, useEffect, useLayoutEffect } = React;

const initialValue = [
  {
    type: 'paragraph',
    children: [
      {
        text: '',
      },
    ],
  },
  {
    type: 'image',
    url: 'http://alidocs.oss-accelerate.aliyuncs.com/a/RBLvJoVbNSebrvVB/deedb8442f54418e9f312ba8f0fa978b0521.png',
    width: 286,
    height: 118,
  },
  {
    type: 'paragraph',
    children: [
      {
        text: 'image:',
      },
      {
        type: 'image',
        url: 'http://alidocs.oss-accelerate.aliyuncs.com/a/RBLvJoVbNSebrvVB/deedb8442f54418e9f312ba8f0fa978b0521.png',
        width: 286,
        height: 118,
        children: [{ text: '' }],
      },
      {
        text: 'test a long paragraph,test a long paragraph,test a long paragraph,test a long paragraph,',
      },
      {
        type: 'image',
        url: 'http://alidocs.oss-accelerate.aliyuncs.com/a/RBLvJoVbNSebrvVB/deedb8442f54418e9f312ba8f0fa978b0521.png',
        width: 286,
        height: 118,
        children: [{ text: '' }],
      },
      {
        text: [
          'test a long paragraph,test a long paragraph,',
          'soft line, soft line',
        ].join('\n'),
      },
    ],
  },
];

// Helpers
function deepClone(v) {
  return JSON.parse(JSON.stringify(v));
}

function getAtPath(root, path) {
  let cur = root[path[0]];
  for (let i = 1; i < path.length; i++) cur = cur.children[path[i]];
  return cur;
}

function comparePaths(a, b) {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] < b[i]) return -1;
    if (a[i] > b[i]) return 1;
  }
  return a.length - b.length;
}

function pathEquals(a, b) {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

function isVoidPoint(p) {
  return p.offset === null;
}

function isCollapsedSel(sel) {
  return (
    pathEquals(sel.anchor.path, sel.focus.path) &&
    sel.anchor.offset === sel.focus.offset
  );
}

function normalizeRange(sel) {
  let { anchor, focus } = sel;
  const c = comparePaths(anchor.path, focus.path);
  if (
    c > 0 ||
    (c === 0 &&
      !isVoidPoint(anchor) &&
      !isVoidPoint(focus) &&
      anchor.offset > focus.offset)
  ) {
    return { anchor: focus, focus: anchor };
  }
  return { anchor, focus };
}

// Delete operations
function deleteVoid(val, path) {
  if (path.length === 1) {
    val.splice(path[0], 1);
    if (val.length === 0) {
      val.push({ type: 'paragraph', children: [{ text: '' }] });

      return { path: [0, 0], offset: 0 };
    }

    const idx = Math.min(path[0], val.length - 1);
    const blk = val[idx];
    if (blk.children && blk.children.length > 0) {
      return 'text' in blk.children[0]
        ? { path: [idx, 0], offset: 0 }
        : { path: [idx, 0], offset: null };
    }
    return { path: [idx], offset: null };
  }
  // Inline void
  const blk = val[path[0]];
  const ci = path[1];
  blk.children.splice(ci, 1);
  // Merge adjacent text nodes that the void was separating
  if (
    ci > 0 &&
    ci < blk.children.length &&
    'text' in blk.children[ci - 1] &&
    'text' in blk.children[ci]
  ) {
    const off = blk.children[ci - 1].text.length;
    blk.children[ci - 1].text += blk.children[ci].text;
    blk.children.splice(ci, 1);
    return { path: [path[0], ci - 1], offset: off };
  }
  if (blk.children.length === 0) {
    blk.children = [{ text: '' }];
  }
  return { path: [path[0], 0], offset: 0 };
}

function deleteRange(val, rawSel) {
  let { anchor, focus } = normalizeRange(rawSel);
  // Single void
  if (
    isVoidPoint(anchor) &&
    isVoidPoint(focus) &&
    pathEquals(anchor.path, focus.path)
  ) {
    return deleteVoid(val, anchor.path);
  }
  // Same text node
  if (pathEquals(anchor.path, focus.path) && !isVoidPoint(anchor)) {
    const n = getAtPath(val, anchor.path);
    n.text = n.text.slice(0, anchor.offset) + n.text.slice(focus.offset);
    return { path: [...anchor.path], offset: anchor.offset };
  }
  // Cross-node
  const aBI = anchor.path[0];
  const fBI = focus.path[0];
  const aTail = isVoidPoint(anchor)
    ? ''
    : getAtPath(val, anchor.path).text.slice(0, anchor.offset);
  const fHead = isVoidPoint(focus)
    ? ''
    : getAtPath(val, focus.path).text.slice(focus.offset);

  let keepBefore = [];
  if (anchor.path.length > 1 && val[aBI].children) {
    keepBefore = val[aBI].children.slice(0, anchor.path[1]);
  }
  let keepAfter = [];
  if (focus.path.length > 1 && val[fBI].children) {
    keepAfter = val[fBI].children.slice(focus.path[1] + 1);
  }
  let merged = [...keepBefore, { text: aTail + fHead }, ...keepAfter];
  if (merged.length === 0) merged = [{ text: '' }];
  if (val[aBI].children) {
    val[aBI].children = merged;
  }
  if (fBI > aBI) val.splice(aBI + 1, fBI - aBI);
  if (val.length === 0) {
    val.push({ type: 'paragraph', children: [{ text: '' }] });
  }
  return { path: [aBI, keepBefore.length], offset: aTail.length };
}

// Merge current block with previous block (backspace at start of block)
function mergeWithPrevBlock(val, blockIdx) {
  if (blockIdx <= 0) return null;
  const prev = val[blockIdx - 1];
  const cur = val[blockIdx];
  // If previous block is a void, delete it
  if (!prev.children) {
    val.splice(blockIdx - 1, 1);
    return cur.children && cur.children.length > 0
      ? { path: [blockIdx - 1, 0], offset: 0 }
      : null;
  }
  // If current block is a void (shouldn't reach here normally)
  if (!cur.children) return null;
  // Merge: append cur's children to prev's children
  const prevLen = prev.children.length;
  const lastPrev = prev.children[prevLen - 1];
  const firstCur = cur.children[0];

  let cursorOffset;
  let cursorChildIdx;

  // If both edges are text, merge them
  if ('text' in lastPrev && 'text' in firstCur) {
    cursorChildIdx = prevLen - 1;
    cursorOffset = lastPrev.text.length;
    lastPrev.text += firstCur.text;
    prev.children.push(...cur.children.slice(1));
  } else {
    cursorChildIdx = prevLen;
    cursorOffset = 'text' in firstCur ? 0 : null;
    prev.children.push(...cur.children);
  }
  val.splice(blockIdx, 1);
  return { path: [blockIdx - 1, cursorChildIdx], offset: cursorOffset };
}

// Merge current block with next block (delete at end of block)
function mergeWithNextBlock(val, blockIdx) {
  if (blockIdx >= val.length - 1) return null;
  const cur = val[blockIdx];
  const next = val[blockIdx + 1];
  if (!next.children) {
    // Next is a void, just delete it
    val.splice(blockIdx + 1, 1);
    const lastIdx = cur.children.length - 1;
    const last = cur.children[lastIdx];
    return {
      path: [blockIdx, lastIdx],
      offset: 'text' in last ? last.text.length : null,
    };
  }
  if (!cur.children) return null;

  const curLen = cur.children.length;
  const lastCur = cur.children[curLen - 1];
  const firstNext = next.children[0];

  let cursorChildIdx = curLen - 1;
  let cursorOffset = 'text' in lastCur ? lastCur.text.length : null;

  if ('text' in lastCur && 'text' in firstNext) {
    lastCur.text += firstNext.text;
    cur.children.push(...next.children.slice(1));
  } else {
    cur.children.push(...next.children);
  }
  val.splice(blockIdx + 1, 1);
  return { path: [blockIdx, cursorChildIdx], offset: cursorOffset };
}

// Split (Enter)
function splitBlock(val, sel) {
  let cursorPath, cursorOffset;
  if (!isCollapsedSel(sel)) {
    const r = deleteRange(val, sel);
    if (!r) return null;
    cursorPath = r.path;
    cursorOffset = r.offset;
  } else {
    const { anchor } = sel;
    if (isVoidPoint(anchor)) {
      // Enter on void: insert empty paragraph after
      const bi = anchor.path[0];
      val.splice(bi + 1, 0, { type: 'paragraph', children: [{ text: '' }] });
      return { path: [bi + 1, 0], offset: 0 };
    }
    cursorPath = anchor.path;
    cursorOffset = anchor.offset;
  }
  const bi = cursorPath[0];
  const ci = cursorPath[1];
  const blk = val[bi];
  if (!blk || !blk.children) return null;
  const textNode = blk.children[ci];
  if (!textNode || !('text' in textNode)) return null;

  const beforeText = textNode.text.slice(0, cursorOffset);
  const afterText = textNode.text.slice(cursorOffset);

  const beforeChildren = blk.children.slice(0, ci);
  beforeChildren.push({ text: beforeText });
  const afterChildren = [{ text: afterText }];
  afterChildren.push(...blk.children.slice(ci + 1));

  blk.children = beforeChildren;
  val.splice(bi + 1, 0, { type: 'paragraph', children: afterChildren });
  return { path: [bi + 1, 0], offset: 0 };
}

// React rendering components
function TextLeaf({ text, path }) {
  return (
    <span data-string="true" data-path={path}>
      {text || emptyText}
    </span>
  );
}

function RenderNode({ element, path, block, renderElement: Element }) {
  if ('text' in element) {
    return <TextLeaf key={path} text={element.text} path={path} />;
  }
  const childPath = path + ',';
  const children = element.children
    ? element.children.map((child, i) => (
        <RenderNode
          key={i}
          element={child}
          path={childPath + i}
          block={false}
          renderElement={Element}
        />
      ))
    : [];
  return (
    <Element
      key={path}
      element={element}
      children={children}
      block={block}
      path={path}
    />
  );
}

// Default renderElement: paragraphs and images
function DefaultRenderElement({ element, children, block, path }) {
  if (element.type === 'paragraph') {
    return (
      <div
        data-paragraph="true"
        data-path={path}
        style={{ position: 'relative' }}>
        {children}
      </div>
    );
  }
  // Void element (image)
  const voidStyle = block
    ? { fontSize: '0px', position: 'relative', outlineStyle: 'none' }
    : {
        display: 'inline-block',
        marginLeft: '2px',
        marginRight: '2px',
        outlineStyle: 'none',
      };

  const imgEl = (
    <img
      key="img"
      src={element.url}
      style={{ width: element.width + 'px', height: element.height + 'px' }}
    />
  );
  if (children.length) {
    // Inline void: tracked empty span, img, untracked trailing span
    return (
      <div
        data-void="true"
        data-inline="true"
        data-path={path}
        style={voidStyle}>
        {children[0]}
        {imgEl}
        <span key="tail" data-string="true">
          {emptyText}
        </span>
      </div>
    );
  }
  // Block void
  return (
    <div data-void="true" data-path={path} style={voidStyle}>
      {imgEl}
    </div>
  );
}

// Editor React component
function Editor() {
  const [c, forceUpdate] = useState(0);
  const valueRef = useRef(null);
  const pendingSelRef = useRef(null);

  const containerRef = useRef(null);
  const contentRef = useRef();
  const underLayerRef = useRef();
  const topLayerRef = useRef();
  const textAreaRef = useRef();
  const ceRef = useRef();

  // Lazy init value
  if (valueRef.current === null) {
    valueRef.current = deepClone(initialValue);
  }
  const value = valueRef.current;

  function setCursor(cursor) {
    pendingSelRef.current = {
      anchor: { path: cursor.path, offset: cursor.offset },
      focus: { path: cursor.path, offset: cursor.offset },
    };
    forceUpdate((c) => c + 1);
  }

  // Initialize ContentEditable once
  useLayoutEffect(() => {
    if (ceRef.current) return;
    const ce = new ContentEditable({
      container: containerRef.current,
      content: contentRef.current,
      underLayer: underLayerRef.current,
      topLayer: topLayerRef.current,
      textArea: textAreaRef.current,
      get value() {
        return valueRef.current;
      },

      // ---- Insert ----
      onInsert({ text, selection }) {
        const value = valueRef.current;
        let cp, co;
        // Void selected -> delete it first
        if (isVoidPoint(selection.anchor) && isCollapsedSel(selection)) {
          const r = deleteVoid(value, selection.anchor.path);
          if (!r) return;
          cp = r.path;
          co = r.offset;
        } else if (!isCollapsedSel(selection)) {
          const r = deleteRange(value, selection);
          if (!r) return;
          cp = r.path;
          co = r.offset;
        } else {
          if (isVoidPoint(selection.anchor)) return;
          cp = selection.anchor.path;
          co = selection.anchor.offset;
        }
        const n = getAtPath(value, cp);
        if (!('text' in n)) return;
        n.text = n.text.slice(0, co) + text + n.text.slice(co);
        setCursor({ path: cp, offset: co + text.length });
      },

      // ---- Backspace ----
      onDeleteBackward({ selection }) {
        const value = valueRef.current;
        // Void selected -> delete it
        if (isVoidPoint(selection.anchor) && isCollapsedSel(selection)) {
          const r = deleteVoid(value, selection.anchor.path);
          if (!r) return;
          setCursor(r);
          return;
        }
        // Range selected -> delete range
        if (!isCollapsedSel(selection)) {
          const r = deleteRange(value, selection);
          if (!r) return;
          setCursor(r);
          return;
        }
        const { anchor } = selection;
        if (isVoidPoint(anchor)) return;

        // At start of text node
        if (anchor.offset <= 0) {
          const bi = anchor.path[0];
          const ci = anchor.path[1];
          if (ci > 0) {
            // Previous sibling in same block
            const prev = value[bi].children[ci - 1];
            if ('text' in prev) {
              // Merge two adjacent text nodes
              const off = prev.text.length;
              const cur = value[bi].children[ci];
              prev.text += cur.text;
              value[bi].children.splice(ci, 1);
              setCursor({ path: [bi, ci - 1], offset: off });
            } else {
              // Previous is a void -> delete it
              const r = deleteVoid(value, [bi, ci - 1]);
              if (r) setCursor(r);
            }
          } else {
            // Start of block -> merge with previous block
            const r = mergeWithPrevBlock(value, bi);
            if (r) setCursor(r);
          }
          return;
        }
        // Normal single-char delete
        const n = getAtPath(value, anchor.path);
        if (!('text' in n)) return;
        n.text =
          n.text.slice(0, anchor.offset - 1) + n.text.slice(anchor.offset);
        setCursor({ path: anchor.path, offset: anchor.offset - 1 });
      },

      // ---- Delete forward ----
      onDeleteForward({ selection }) {
        const value = valueRef.current;
        // Void selected -> delete it
        if (isVoidPoint(selection.anchor) && isCollapsedSel(selection)) {
          const r = deleteVoid(value, selection.anchor.path);
          if (r) setCursor(r);
          return;
        }
        // Range selected -> delete range
        if (!isCollapsedSel(selection)) {
          const r = deleteRange(value, selection);
          if (!r) return;
          setCursor(r);
          return;
        }
        const { anchor } = selection;
        if (isVoidPoint(anchor)) return;
        const n = getAtPath(value, anchor.path);
        if (!('text' in n)) return;

        // At end of text node
        if (anchor.offset >= n.text.length) {
          const bi = anchor.path[0];
          const ci = anchor.path[1];
          const blk = value[bi];
          if (ci < blk.children.length - 1) {
            // Next sibling in same block
            const next = blk.children[ci + 1];
            if ('text' in next) {
              n.text += next.text;
              blk.children.splice(ci + 1, 1);
              setCursor({ path: anchor.path, offset: anchor.offset });
            } else {
              // Next is a void -> delete it
              const r = deleteVoid(value, [bi, ci + 1]);
              if (r) setCursor({ path: anchor.path, offset: anchor.offset });
            }
          } else {
            // End of block -> merge with next block
            const r = mergeWithNextBlock(value, bi);
            if (r) setCursor(r);
          }
          return;
        }
        // Normal forward delete
        n.text =
          n.text.slice(0, anchor.offset) + n.text.slice(anchor.offset + 1);
        setCursor({ path: anchor.path, offset: anchor.offset });
      },

      // ---- Enter ----
      onEnter({ selection }) {
        const value = valueRef.current;
        const r = splitBlock(value, selection);
        if (r) setCursor(r);
      },

      // ---- Select ----
      onSelect({ selection }) {
        // console.log('onSelect', JSON.stringify(selection));
      },
    });
    ceRef.current = ce;
    return () => ce.destroy();
  }, []);

  // After every render, restore pending selection
  useLayoutEffect(() => {
    const ce = ceRef.current;
    if (!ce) return;
    const sel = pendingSelRef.current;
    if (sel) {
      pendingSelRef.current = null;
      ce.restoreSelection(sel);
    }
  });

  return (
    <div ref={containerRef} className="container">
      <div ref={underLayerRef} style={{ position: 'relative', zIndex: 50 }} />
      <textarea ref={textAreaRef} rows={1} style={textAreaStyle} />
      <div ref={topLayerRef} style={{ position: 'relative', zIndex: 150 }} />
      <div ref={contentRef} className="content">
        {value.map((el, i) => (
          <RenderNode
            key={i}
            element={el}
            path={'' + i}
            block={true}
            renderElement={DefaultRenderElement}
          />
        ))}
      </div>
    </div>
  );
}

// Mount
ReactDOM.render(<Editor />, document.getElementById('app'));

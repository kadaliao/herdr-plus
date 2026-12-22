// 假的界面元素：任何方法都能链式调用，记下 id、子元素和点击处理函数，测试靠 id 找到它来“点”。
export class El {
  constructor(kind, args = []) {
    this.kind = kind;
    this.args = args;
    this.key = null;
    this.kids = [];
    this.handlers = {};
    this.tip = null;
    return new Proxy(this, {
      get(target, name, proxy) {
        if (name in target || typeof name === 'symbol') return target[name];
        if (name === 'then') return undefined;
        return (...a) => target.call(name, a, proxy);
      },
    });
  }

  call(name, a, proxy) {
    if (name === 'id') this.key = String(a[0]);
    else if (name === 'child') { if (a[0] != null && a[0] !== false) this.kids.push(a[0]); }
    else if (name === 'children') this.kids.push(...(a[0] ?? []).filter((c) => c != null && c !== false));
    else if (name === 'when') { if (a[0]) return a[1](proxy) ?? proxy; }
    else if (name === 'tooltip') this.tip = a[0];
    else if (name.startsWith('on_')) this.handlers[name] = typeof a[0] === 'function' ? a[0] : a[1];
    else if (['hover', 'active', 'focus'].includes(name) && typeof a[0] === 'function') a[0](new El('style'));
    return proxy;
  }
}

export const el = (kind) => (...args) => new El(kind, args);

/** 整棵树里所有的元素（包括输入框这类包了一层的）。 */
export function* walk(node) {
  if (!node || typeof node !== 'object') return;
  if (node instanceof El) {
    yield node;
    for (const kid of node.kids) yield* walk(kid);
    for (const a of node.args) yield* walk(a);
  }
}

export function find(root, id) {
  for (const node of walk(root)) if (node.key === id) return node;
  return null;
}

/** 树里所有的文字，用来断言界面上显示了什么。 */
export function text(root) {
  const out = [];
  const visit = (node) => {
    if (node == null || node === false) return;
    if (typeof node === 'string' || typeof node === 'number') { out.push(String(node)); return; }
    if (!(node instanceof El)) return;
    if (node.kind === 'markdown') out.push(String(node.args[1] ?? ''));
    if (node.kind === 'editor') out.push(node.args[0].value());
    node.kids.forEach(visit);
  };
  visit(root);
  return out.join(' ');
}

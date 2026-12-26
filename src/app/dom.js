const SVG = new Set(['svg', 'path', 'rect']);
const PROPERTIES = new Set(['value', 'checked', 'disabled', 'hidden', 'selected', 'textContent', 'readOnly']);

export function h(tag, props = {}, ...children) {
  const node = SVG.has(tag) ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value === null || value === undefined) continue;
    if (name.startsWith('on')) node.addEventListener(name.slice(2), value);
    else if (PROPERTIES.has(name)) node[name] = value;
    else if (value !== false) node.setAttribute(name, value === true ? '' : value);
  }
  fill(node, children);
  return node;
}

export function fill(node, ...children) {
  node.replaceChildren(...children.flat(Infinity).filter((child) => child !== null && child !== undefined && child !== false));
  return node;
}

export const vary = (node, values) => { Object.entries(values).forEach(([name, value]) => node.style.setProperty(`--${name}`, value)); return node; };

const DRAWINGS = {
  leak: 'M8 1.2 15.4 14.4H.6L8 1.2Zm-.95 4.6.25 4.3h1.4l.25-4.3h-1.9ZM8 10.9a.95.95 0 1 0 0 1.9.95.95 0 0 0 0-1.9Z',
  hold: 'M8 .8a7.2 7.2 0 1 0 0 14.4A7.2 7.2 0 0 0 8 .8Zm3.9 5.2-4.7 5L4 8l1.1-1.2 2 1.9 3.6-3.8L11.9 6Z',
  warn: 'M8 .8a7.2 7.2 0 1 0 0 14.4A7.2 7.2 0 0 0 8 .8ZM7.1 4h1.8l-.25 5h-1.3L7.1 4ZM8 10a.95.95 0 1 1 0 1.9A.95.95 0 0 1 8 10Z',
  next: 'm5.6 2.6 1.2-1.1L12.9 8l-6.1 6.5-1.2-1.1L10.6 8l-5-5.4Z',
};

export const icon = (name) => h('svg', { viewBox: '0 0 16 16', class: `icon ${name}`, 'aria-hidden': 'true' }, h('path', { d: DRAWINGS[name], 'fill-rule': 'evenodd' }));

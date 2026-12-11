/**
 * Strict Zero-Trust SVG Allowlist Parser & Serializer (Isomorphic: Server + Client).
 *
 * Security model:
 * - Never relies on regex blacklisting.
 * - Parses input with a state-machine tokenizer and keeps ONLY strictly allowlisted
 *   geometric SVG tags and strictly validated presentation/geometry attributes.
 * - Drops all scripts, event handlers, foreignObject, animate/set, use/image/a/style,
 *   href/xlink:href, javascript:/data:/vbscript:/url() payloads, and text nodes.
 * - Enables SafeSvgRenderer to render custom icons via pure React.createElement
 *   with ZERO dangerouslySetInnerHTML.
 */

export type SafeSvgChildTag =
  | 'g'
  | 'path'
  | 'circle'
  | 'ellipse'
  | 'rect'
  | 'line'
  | 'polyline'
  | 'polygon';

export interface SafeSvgNode {
  tag: SafeSvgChildTag;
  attrs: Record<string, string>;
  children: SafeSvgNode[];
}

export interface SafeSvgDocument {
  viewBox: string;
  attrs: Record<string, string>;
  children: SafeSvgNode[];
}

const MAX_RAW_SVG_LENGTH = 51200; // 50KB cap
const MAX_SVG_NODES = 120;
const MAX_SVG_DEPTH = 12;

const ALLOWED_CHILD_TAGS = new Set<string>([
  'g',
  'path',
  'circle',
  'ellipse',
  'rect',
  'line',
  'polyline',
  'polygon',
]);

const PRESENTATION_ATTRS = new Set<string>([
  'fill',
  'stroke',
  'stroke-width',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-miterlimit',
  'stroke-opacity',
  'fill-opacity',
  'fill-rule',
  'clip-rule',
  'opacity',
]);

const TAG_ALLOWED_ATTRS: Record<'svg' | SafeSvgChildTag, Set<string>> = {
  svg: new Set(['viewbox', ...PRESENTATION_ATTRS]),
  g: new Set(['transform', ...PRESENTATION_ATTRS]),
  path: new Set(['d', 'transform', ...PRESENTATION_ATTRS]),
  circle: new Set(['cx', 'cy', 'r', 'transform', ...PRESENTATION_ATTRS]),
  ellipse: new Set(['cx', 'cy', 'rx', 'ry', 'transform', ...PRESENTATION_ATTRS]),
  rect: new Set(['x', 'y', 'width', 'height', 'rx', 'ry', 'transform', ...PRESENTATION_ATTRS]),
  line: new Set(['x1', 'y1', 'x2', 'y2', 'transform', ...PRESENTATION_ATTRS]),
  polyline: new Set(['points', 'transform', ...PRESENTATION_ATTRS]),
  polygon: new Set(['points', 'transform', ...PRESENTATION_ATTRS]),
};

const DANGEROUS_VALUE_PATTERN = /(javascript:|vbscript:|data:|expression\s*\(|url\s*\(|[<>])/i;
const VIEWBOX_PATTERN = /^-?\d+(?:\.\d+)?(?:[\s,]+-?\d+(?:\.\d+)?){3}$/;
const NUMERIC_PATTERN = /^-?\d+(?:\.\d+)?(?:%|px)?$/;
const PATH_DATA_PATTERN = /^[MmZzLlHhVvCcSsQqTtAa0-9.,\s+-]+$/;
const POINTS_PATTERN = /^[0-9.,\s+-]+$/;
const COLOR_PATTERN = /^(none|currentcolor|transparent|#[0-9a-f]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)|[a-z]{3,20})$/i;
const LINECAP_PATTERN = /^(butt|round|square)$/i;
const LINEJOIN_PATTERN = /^(miter|round|bevel|arcs|miter-clip)$/i;
const FILL_RULE_PATTERN = /^(nonzero|evenodd)$/i;
const TRANSFORM_PATTERN = /^(?:\s*(?:translate|scale|rotate|skewX|skewY|matrix)\(\s*-?\d+(?:\.\d+)?(?:[\s,]+-?\d+(?:\.\d+)?){0,5}\s*\))+$/;

function decodeBasicEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex: string) => {
      const cp = Number.parseInt(hex, 16);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    })
    .replace(/&#(\d+);?/g, (_, dec: string) => {
      const cp = Number.parseInt(dec, 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    })
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&');
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function validateAttributeValue(attrNameLower: string, rawValue: string): string | null {
  const decoded = decodeBasicEntities(rawValue).trim();
  if (!decoded || decoded.length > 4096) return null;
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(decoded)) return null;
  if (DANGEROUS_VALUE_PATTERN.test(decoded)) return null;

  switch (attrNameLower) {
    case 'viewbox':
      return VIEWBOX_PATTERN.test(decoded) ? decoded.replace(/,/g, ' ').replace(/\s+/g, ' ') : null;
    case 'd':
      return PATH_DATA_PATTERN.test(decoded) ? decoded : null;
    case 'points':
    case 'stroke-dasharray':
      return POINTS_PATTERN.test(decoded) ? decoded : null;
    case 'fill':
    case 'stroke':
      return COLOR_PATTERN.test(decoded) ? decoded : null;
    case 'stroke-linecap':
      return LINECAP_PATTERN.test(decoded) ? decoded.toLowerCase() : null;
    case 'stroke-linejoin':
      return LINEJOIN_PATTERN.test(decoded) ? decoded.toLowerCase() : null;
    case 'fill-rule':
    case 'clip-rule':
      return FILL_RULE_PATTERN.test(decoded) ? decoded.toLowerCase() : null;
    case 'transform':
      return TRANSFORM_PATTERN.test(decoded) ? decoded : null;
    default:
      return NUMERIC_PATTERN.test(decoded) ? decoded : null;
  }
}

function canonicalAttrKey(attrNameLower: string): string {
  if (attrNameLower === 'viewbox') return 'viewBox';
  return attrNameLower;
}

function parseAttributes(
  attrSource: string,
  tagName: 'svg' | SafeSvgChildTag,
): Record<string, string> {
  const allowed = TAG_ALLOWED_ATTRS[tagName];
  const result: Record<string, string> = {};
  const len = attrSource.length;
  let i = 0;

  while (i < len) {
    while (i < len && /[\s/]/.test(attrSource[i])) i++;
    if (i >= len) break;

    const nameStart = i;
    while (i < len && !/[\s=/>]/.test(attrSource[i])) i++;
    const rawName = attrSource.slice(nameStart, i).trim();
    if (!rawName) {
      i++;
      continue;
    }

    while (i < len && /\s/.test(attrSource[i])) i++;

    let rawVal = '';
    if (i < len && attrSource[i] === '=') {
      i++;
      while (i < len && /\s/.test(attrSource[i])) i++;
      if (i < len && (attrSource[i] === '"' || attrSource[i] === "'")) {
        const quote = attrSource[i];
        i++;
        const valStart = i;
        while (i < len && attrSource[i] !== quote) i++;
        rawVal = attrSource.slice(valStart, i);
        if (i < len && attrSource[i] === quote) i++;
      } else {
        const valStart = i;
        while (i < len && !/[\s/>]/.test(attrSource[i])) i++;
        rawVal = attrSource.slice(valStart, i);
      }
    }

    const lowerName = rawName.toLowerCase();
    // Explicitly ignore any event handler or namespaced/xlink attribute
    if (lowerName.startsWith('on') || lowerName.includes(':')) continue;
    if (!allowed.has(lowerName)) continue;

    const validated = validateAttributeValue(lowerName, rawVal);
    if (validated !== null) {
      result[canonicalAttrKey(lowerName)] = validated;
    }
  }

  return result;
}

function stripNonElementDeclarations(input: string): string {
  return input
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\?[\s\S]*?\?>/g, '')
    .replace(/<!DOCTYPE[\s\S]*?>/gi, '')
    .replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '');
}

/**
 * Parses an SVG string into a strictly allowlisted SafeSvgDocument AST.
 * Returns null if the input contains no valid geometric SVG content.
 */
export function parseSafeSvgIcon(rawSvg: string): SafeSvgDocument | null {
  if (!rawSvg || typeof rawSvg !== 'string') return null;
  if (rawSvg.length > MAX_RAW_SVG_LENGTH) return null;

  let source = stripNonElementDeclarations(rawSvg).trim();
  if (!source) return null;

  // Allow pasting bare icon geometry fragments (e.g. <path d="..."/>) by wrapping in a standard icon root
  if (!/<svg\b/i.test(source)) {
    if (/<(?:path|circle|ellipse|rect|line|polyline|polygon|g)\b/i.test(source)) {
      source = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${source}</svg>`;
    } else {
      return null;
    }
  }

  let rootAttrs: Record<string, string> | null = null;
  const rootChildren: SafeSvgNode[] = [];
  const stack: Array<{ tag: 'svg' | SafeSvgChildTag; children: SafeSvgNode[] }> = [];
  let skipDepth = 0;
  let totalNodes = 0;

  let pos = 0;
  const len = source.length;

  while (pos < len) {
    const lt = source.indexOf('<', pos);
    if (lt === -1) break;

    // Find matching '>' respecting quoted attribute values
    let gt = -1;
    let quote: string | null = null;
    for (let j = lt + 1; j < len; j++) {
      const ch = source[j];
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        gt = j;
        break;
      }
    }

    if (gt === -1) break;
    pos = gt + 1;

    const rawTagContent = source.slice(lt + 1, gt).trim();
    if (!rawTagContent || rawTagContent.startsWith('!') || rawTagContent.startsWith('?')) {
      continue;
    }

    // Closing tag
    if (rawTagContent.startsWith('/')) {
      const closeName = rawTagContent.slice(1).trim().toLowerCase();
      if (skipDepth > 0) {
        skipDepth--;
        continue;
      }
      if (stack.length > 0 && stack[stack.length - 1].tag === closeName) {
        stack.pop();
        if (closeName === 'svg') {
          break; // Finished parsing the first root <svg> element
        }
      }
      continue;
    }

    const isSelfClosing = rawTagContent.endsWith('/');
    const inner = isSelfClosing ? rawTagContent.slice(0, -1).trim() : rawTagContent;
    const spaceIdx = inner.search(/\s/);
    const tagName = (spaceIdx === -1 ? inner : inner.slice(0, spaceIdx)).toLowerCase();
    const attrPart = spaceIdx === -1 ? '' : inner.slice(spaceIdx + 1);

    if (skipDepth > 0) {
      if (!isSelfClosing) skipDepth++;
      continue;
    }

    // Wait for root <svg>
    if (rootAttrs === null) {
      if (tagName !== 'svg') {
        if (!isSelfClosing) skipDepth++;
        continue;
      }
      rootAttrs = parseAttributes(attrPart, 'svg');
      if (!isSelfClosing) {
        stack.push({ tag: 'svg', children: rootChildren });
      }
      continue;
    }

    // Inside <svg>: only allow strictly allowlisted child tags
    if (!ALLOWED_CHILD_TAGS.has(tagName) || stack.length >= MAX_SVG_DEPTH || totalNodes >= MAX_SVG_NODES) {
      if (!isSelfClosing) skipDepth++;
      continue;
    }

    const safeTag = tagName as SafeSvgChildTag;
    const node: SafeSvgNode = {
      tag: safeTag,
      attrs: parseAttributes(attrPart, safeTag),
      children: [],
    };
    totalNodes++;

    const parent = stack[stack.length - 1];
    if (parent) {
      parent.children.push(node);
    }

    if (!isSelfClosing) {
      stack.push({ tag: safeTag, children: node.children });
    }
  }

  if (rootAttrs === null || rootChildren.length === 0) {
    return null;
  }

  const viewBox = rootAttrs.viewBox || '0 0 24 24';
  const cleanRootAttrs: Record<string, string> = {};
  for (const [k, v] of Object.entries(rootAttrs)) {
    if (k !== 'viewBox') {
      cleanRootAttrs[k] = v;
    }
  }

  return {
    viewBox,
    attrs: cleanRootAttrs,
    children: rootChildren,
  };
}

function serializeNode(node: SafeSvgNode): string {
  const attrStr = Object.entries(node.attrs)
    .map(([k, v]) => ` ${k}="${escapeXmlAttr(v)}"`)
    .join('');

  if (node.children.length === 0) {
    return `<${node.tag}${attrStr}/>`;
  }

  const childrenStr = node.children.map(serializeNode).join('');
  return `<${node.tag}${attrStr}>${childrenStr}</${node.tag}>`;
}

/**
 * Sanitizes and canonically re-serializes a custom SVG icon string.
 * Returns '' if no valid, safe SVG icon elements remain.
 */
export function sanitizeCustomSvgIcon(rawSvg: string): string {
  const parsed = parseSafeSvgIcon(rawSvg);
  if (!parsed) return '';

  const rootAttrPairs: Array<[string, string]> = [
    ['xmlns', 'http://www.w3.org/2000/svg'],
    ['viewBox', parsed.viewBox],
    ...Object.entries(parsed.attrs),
  ];

  const rootAttrStr = rootAttrPairs
    .map(([k, v]) => ` ${k}="${escapeXmlAttr(v)}"`)
    .join('');

  const body = parsed.children.map(serializeNode).join('');
  const serialized = `<svg${rootAttrStr}>${body}</svg>`;
  return serialized.length <= MAX_RAW_SVG_LENGTH ? serialized : '';
}

const SVG_ATTR_TO_REACT_PROP: Record<string, string> = {
  'stroke-width': 'strokeWidth',
  'stroke-linecap': 'strokeLinecap',
  'stroke-linejoin': 'strokeLinejoin',
  'stroke-dasharray': 'strokeDasharray',
  'stroke-dashoffset': 'strokeDashoffset',
  'stroke-miterlimit': 'strokeMiterlimit',
  'stroke-opacity': 'strokeOpacity',
  'fill-opacity': 'fillOpacity',
  'fill-rule': 'fillRule',
  'clip-rule': 'clipRule',
};

export function toReactSvgProps(attrs: Record<string, string>): Record<string, string> {
  const reactProps: Record<string, string> = {};
  for (const [k, v] of Object.entries(attrs)) {
    const reactKey = SVG_ATTR_TO_REACT_PROP[k] || k;
    reactProps[reactKey] = v;
  }
  return reactProps;
}

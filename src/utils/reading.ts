const stripFrontmatterAndFences = (source: string): string =>
  source
    .replace(/^---[\s\S]*?---\s*/, '')
    .replace(/```[\s\S]*?```/g, ' ');

const countDelimiterDelta = (line: string, openChar: string, closeChar: string): number => {
  let delta = 0;
  for (const ch of line) {
    if (ch === openChar) delta++;
    else if (ch === closeChar) delta--;
  }
  return delta;
};

const isImportEnd = (trimmed: string, braceDepth: number): boolean =>
  braceDepth <= 0 && (/(?:from\s+)?['"][^'"]+['"];?$/.test(trimmed) || trimmed.endsWith(';'));

const stripEsmBlocks = (source: string): string => {
  const kept: string[] = [];
  let inBlock: 'import' | 'export' | null = null;
  let braces = 0;
  let brackets = 0;
  let parens = 0;

  const trackLine = (line: string, reset: boolean): void => {
    if (reset) {
      braces = 0;
      brackets = 0;
      parens = 0;
    }
    braces += countDelimiterDelta(line, '{', '}');
    brackets += countDelimiterDelta(line, '[', ']');
    parens += countDelimiterDelta(line, '(', ')');
  };

  for (const line of source.split('\n')) {
    const trimmed = line.trim();
    if (!inBlock && /^import\s+/.test(trimmed)) {
      trackLine(line, true);
      if (!isImportEnd(trimmed, braces)) inBlock = 'import';
      continue;
    }
    if (inBlock === 'import') {
      trackLine(line, false);
      if (isImportEnd(trimmed, braces)) inBlock = null;
      continue;
    }
    if (!inBlock && /^export\s+(?:const|let|var|function|default)\b/.test(trimmed)) {
      trackLine(line, true);
      if (braces > 0 || brackets > 0 || parens > 0 || /[=,]$/.test(trimmed)) {
        inBlock = 'export';
      }
      continue;
    }
    if (inBlock === 'export') {
      trackLine(line, false);
      if (braces <= 0 && brackets <= 0 && parens <= 0 && !trimmed.endsWith(',')) {
        inBlock = null;
      }
      continue;
    }
    kept.push(line);
  }

  return kept.join('\n');
};

const findJsxTagEnd = (source: string, start: number): number => {
  let j = start + 1;
  let braceDepth = 0;
  let quote: string | null = null;

  while (j < source.length) {
    const ch = source[j];
    if (quote) {
      j += ch === '\\' ? 2 : 1;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
    } else if (ch === '{') {
      braceDepth++;
    } else if (ch === '}' && braceDepth > 0) {
      braceDepth--;
    } else if (ch === '>' && braceDepth === 0) {
      return j + 1;
    } else if (braceDepth === 0 && ch === '\n' && source[j + 1] === '\n') {
      return -1;
    }
    j++;
  }

  return -1;
};

const stripJsxAndHtmlTags = (source: string): string => {
  let out = '';
  let i = 0;

  while (i < source.length) {
    if (source[i] === '<' && /[A-Za-z/]/.test(source[i + 1] ?? '')) {
      const end = findJsxTagEnd(source, i);
      if (end !== -1) {
        out += ' ';
        i = end;
        continue;
      }
    }
    out += source[i++];
  }

  return out;
};

export function stripMdxToPlainText(markdown: string | undefined): string {
  if (!markdown) {
    return '';
  }

  const cleaned = stripEsmBlocks(stripFrontmatterAndFences(markdown))
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ');

  return stripJsxAndHtmlTags(cleaned)
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/[*_~]+/g, '')
    .replace(/(?<!\\)\{[^}]*\}/g, ' ')
    .replace(/\\([{}])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractHeadingsFromMdx(markdown: string | undefined): string[] {
  if (!markdown) {
    return [];
  }

  const headings: string[] = [];
  const withoutFrontmatter = stripEsmBlocks(stripFrontmatterAndFences(markdown));

  for (const line of withoutFrontmatter.split('\n')) {
    const match = /^(#{2,3})\s+(.+?)\s*#*\s*$/.exec(line.trim());
    if (!match) {
      continue;
    }
    const text = match[2]
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/[*_`~]+/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (text) {
      headings.push(text);
    }
  }

  return headings;
}

const INTERNAL_CONTENT_LINK_PATTERNS = [
  /\]\((\/(?:essays|bits|logic-modules)\/[a-z0-9-]+(?:\/)?)(?:#[^)\s]*)?\)/gi,
  /<a\b[^>]*\bhref=["'](\/(?:essays|bits|logic-modules)\/[a-z0-9-]+(?:\/)?)(?:#[^"'\s]*)?["']/gi,
] as const;

export function extractInternalLinks(markdown: string | undefined): string[] {
  if (!markdown) {
    return [];
  }

  const links = new Set<string>();
  for (const pattern of INTERNAL_CONTENT_LINK_PATTERNS) {
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(markdown)) !== null) {
      const rawPath = match[1].toLowerCase();
      links.add(rawPath.endsWith('/') ? rawPath : `${rawPath}/`);
    }
  }

  return [...links];
}

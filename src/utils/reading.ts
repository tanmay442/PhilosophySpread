const stripFrontmatterAndFences = (source: string): string =>
  source
    .replace(/^---[\s\S]*?---\s*/, '')
    .replace(/```[\s\S]*?```/g, ' ');

const stripEsmBlocks = (source: string): string => {
  const lines = source.split('\n');
  const kept: string[] = [];
  let inBlock: 'import' | 'export' | null = null;
  let braceDepth = 0;
  let bracketDepth = 0;
  let parenDepth = 0;

  const updateDepths = (line: string): void => {
    for (const ch of line) {
      if (ch === '{') braceDepth++;
      else if (ch === '}') braceDepth--;
      else if (ch === '[') bracketDepth++;
      else if (ch === ']') bracketDepth--;
      else if (ch === '(') parenDepth++;
      else if (ch === ')') parenDepth--;
    }
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!inBlock && /^import\s+/.test(trimmed)) {
      braceDepth = 0;
      bracketDepth = 0;
      parenDepth = 0;
      updateDepths(line);
      const isComplete =
        braceDepth <= 0 &&
        (/(?:from\s+)?['"][^'"]+['"];?$/.test(trimmed) || trimmed.endsWith(';'));
      if (!isComplete) {
        inBlock = 'import';
      }
      continue;
    }

    if (inBlock === 'import') {
      updateDepths(line);
      if (braceDepth <= 0 && (/(?:from\s+)?['"][^'"]+['"];?$/.test(trimmed) || trimmed.endsWith(';'))) {
        inBlock = null;
      }
      continue;
    }

    if (!inBlock && /^export\s+(?:const|let|var|function|default)\b/.test(trimmed)) {
      braceDepth = 0;
      bracketDepth = 0;
      parenDepth = 0;
      updateDepths(line);
      const continues =
        braceDepth > 0 ||
        bracketDepth > 0 ||
        parenDepth > 0 ||
        trimmed.endsWith('=') ||
        trimmed.endsWith(',');
      if (continues) {
        inBlock = 'export';
      }
      continue;
    }

    if (inBlock === 'export') {
      updateDepths(line);
      if (braceDepth <= 0 && bracketDepth <= 0 && parenDepth <= 0 && !trimmed.endsWith(',')) {
        inBlock = null;
      }
      continue;
    }

    kept.push(line);
  }

  return kept.join('\n');
};

const stripJsxAndHtmlTags = (source: string): string => {
  let out = '';
  let i = 0;
  const len = source.length;

  while (i < len) {
    if (source[i] === '<' && /[A-Za-z/]/.test(source[i + 1] ?? '')) {
      let j = i + 1;
      let braceDepth = 0;
      let quote: string | null = null;
      let closed = false;

      while (j < len) {
        const ch = source[j];
        if (quote) {
          if (ch === '\\') {
            j += 2;
            continue;
          }
          if (ch === quote) quote = null;
        } else if (ch === '"' || ch === "'" || ch === '`') {
          quote = ch;
        } else if (ch === '{') {
          braceDepth++;
        } else if (ch === '}' && braceDepth > 0) {
          braceDepth--;
        } else if (ch === '>' && braceDepth === 0) {
          closed = true;
          j++;
          break;
        } else if (braceDepth === 0 && ch === '\n' && source[j + 1] === '\n') {
          break;
        }
        j++;
      }

      if (closed) {
        out += ' ';
        i = j;
        continue;
      }
    }

    out += source[i];
    i++;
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
    .replace(/\{[^}]*\}/g, ' ')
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

const INTERNAL_CONTENT_LINK_PATTERN =
  /\]\((\/(?:essays|bits|logic-modules)\/[a-z0-9-]+(?:\/)?)(?:#[^)\s]*)?\)/gi;

export function extractInternalLinks(markdown: string | undefined): string[] {
  if (!markdown) {
    return [];
  }

  const links = new Set<string>();
  let match: RegExpExecArray | null;
  INTERNAL_CONTENT_LINK_PATTERN.lastIndex = 0;

  while ((match = INTERNAL_CONTENT_LINK_PATTERN.exec(markdown)) !== null) {
    const rawPath = match[1].toLowerCase();
    links.add(rawPath.endsWith('/') ? rawPath : `${rawPath}/`);
  }

  return [...links];
}

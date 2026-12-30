const WORDS_PER_MINUTE = 220;

interface ReadingTimeEstimate {
  words: number;
  minutes: number;
  label: string;
  isoDuration: string;
}

const stripEsmBlocks = (source: string): string => {
  const lines = source.split('\n');
  const kept: string[] = [];
  let inExportBlock = false;
  let braceDepth = 0;
  let bracketDepth = 0;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!inExportBlock && /^import\s+/.test(trimmed)) {
      continue;
    }
    if (!inExportBlock && /^export\s+(?:const|let|var|function|default)\b/.test(trimmed)) {
      inExportBlock = true;
      braceDepth = 0;
      bracketDepth = 0;
    }
    if (inExportBlock) {
      for (const ch of line) {
        if (ch === '{') braceDepth++;
        else if (ch === '}') braceDepth--;
        else if (ch === '[') bracketDepth++;
        else if (ch === ']') bracketDepth--;
      }
      if (braceDepth <= 0 && bracketDepth <= 0 && (trimmed.endsWith(';') || trimmed.endsWith(']') || trimmed.endsWith('}'))) {
        inExportBlock = false;
      }
      continue;
    }
    kept.push(line);
  }

  return kept.join('\n');
};

export function stripMdxToPlainText(markdown: string | undefined): string {
  if (!markdown) {
    return '';
  }

  return stripEsmBlocks(markdown)
    .replace(/^---[\s\S]*?---\s*/, '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>\n]+\/>/g, ' ')
    .replace(/<\/?[A-Za-z][^>\n]*>/g, ' ')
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
  const withoutFrontmatter = stripEsmBlocks(markdown)
    .replace(/^---[\s\S]*?---\s*/, '')
    .replace(/```[\s\S]*?```/g, '');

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

export function estimateReadingTime(body: string | undefined): ReadingTimeEstimate {
  const plainText = stripMdxToPlainText(body);
  const words = plainText ? plainText.split(/\s+/).filter(Boolean).length : 0;
  const minutes = Math.max(1, Math.ceil(words / WORDS_PER_MINUTE));

  return {
    words,
    minutes,
    label: `${minutes} min read`,
    isoDuration: `PT${minutes}M`,
  };
}

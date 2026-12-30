import { extractInternalLinks } from './reading';
import type { SearchItemType } from './search';

export interface ContentGraphNode {
  type: SearchItemType;
  id: string;
  url: string;
  title: string;
  description: string;
  meta: string;
  category: string;
  tags: readonly string[];
  section?: string;
  related?: readonly string[];
  body?: string;
}

export interface RelatedContentItem {
  node: ContentGraphNode;
  reason: string;
  score: number;
}

const SECTION_TAG_AFFINITY: Readonly<Record<string, readonly string[]>> = {
  'formal-logic': ['logic', 'science', 'paradox'],
  'informal-reasoning': ['logic', 'psychology', 'ethics', 'paradox', 'thought experiments'],
};

const normalizeRelatedRef = (ref: string): string => {
  const trimmed = ref.trim().toLowerCase().replace(/^\/+|\/+$/g, '');
  return trimmed ? `/${trimmed}/` : '';
};

const normalizeTagSet = (node: ContentGraphNode): Set<string> => {
  const tags = new Set<string>(node.tags.map((tag) => tag.toLowerCase()));
  if (node.section) {
    for (const affinity of SECTION_TAG_AFFINITY[node.section] ?? []) {
      tags.add(affinity);
    }
  }
  return tags;
};

export function getRelatedContent(
  currentUrl: string,
  allNodes: readonly ContentGraphNode[],
  limit = 3,
  options: { excludeTypes?: readonly SearchItemType[] } = {},
): RelatedContentItem[] {
  const normalizedCurrentUrl = normalizeRelatedRef(currentUrl);
  const current = allNodes.find((node) => normalizeRelatedRef(node.url) === normalizedCurrentUrl);
  if (!current) {
    return [];
  }

  const excludedTypes = new Set(options.excludeTypes ?? []);

  const currentTags = normalizeTagSet(current);
  const currentExplicit = new Set((current.related ?? []).map(normalizeRelatedRef));
  const currentOutgoingLinks = new Set(extractInternalLinks(current.body));
  const currentCategory = current.category.trim().toLowerCase();

  const scored: RelatedContentItem[] = [];

  for (const candidate of allNodes) {
    const candidateUrl = normalizeRelatedRef(candidate.url);
    if (candidateUrl === normalizedCurrentUrl || excludedTypes.has(candidate.type)) {
      continue;
    }

    const candidateExplicit = new Set((candidate.related ?? []).map(normalizeRelatedRef));
    const candidateOutgoingLinks = new Set(extractInternalLinks(candidate.body));
    const candidateTags = normalizeTagSet(candidate);
    const candidateCategory = candidate.category.trim().toLowerCase();

    let score = 0;
    let reason = '';

    if (currentExplicit.has(candidateUrl) || candidateExplicit.has(normalizedCurrentUrl)) {
      score += 60;
      reason = 'Recommended reading';
    }

    if (currentOutgoingLinks.has(candidateUrl)) {
      score += 42;
      reason ||= 'Referenced in this piece';
    } else if (candidateOutgoingLinks.has(normalizedCurrentUrl)) {
      score += 42;
      reason ||= 'References this piece';
    }

    const sharedTags = [...currentTags].filter((tag) => candidateTags.has(tag));
    if (sharedTags.length > 0) {
      score += sharedTags.length * 15;
      if (current.type === 'logic-module' && sharedTags.includes('logic')) {
        score += 18;
      }
      reason ||= `Shared topic: ${sharedTags[0]}`;
    }

    if (currentCategory && currentCategory === candidateCategory) {
      score += 12;
      reason ||= `Same category: ${candidate.category}`;
    }

    if (score > 0 && candidate.type !== current.type) {
      score += 4;
    }

    if (score > 0) {
      scored.push({ node: candidate, score, reason: reason || candidate.meta });
    }
  }

  return scored
    .sort((a, b) => b.score - a.score || a.node.title.localeCompare(b.node.title))
    .slice(0, limit);
}

interface ModuleNodeLike {
  id: string;
  data: {
    moduleNumber: string;
    title: string;
    prerequisites: readonly string[];
  };
}

export function getUnlockingModules<T extends ModuleNodeLike>(
  moduleNumber: string,
  allModules: readonly T[],
): T[] {
  const target = moduleNumber.trim().toUpperCase();
  return allModules.filter((module) =>
    module.data.prerequisites.some((prereq) => prereq.trim().toUpperCase() === target),
  );
}

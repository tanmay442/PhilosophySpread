export const LOGIC_SECTIONS = [
  { id: 'formal-logic', label: 'Formal Logic' },
  { id: 'informal-reasoning', label: 'Informal & Critical Reasoning' },
] as const;

export type LogicSectionId = (typeof LOGIC_SECTIONS)[number]['id'];

export const LOGIC_SECTION_IDS = LOGIC_SECTIONS.map((section) => section.id);

export const DIFFICULTIES = ['Basic', 'Intermediate', 'Advanced'] as const;

export type Difficulty = (typeof DIFFICULTIES)[number];

export const getLogicSectionLabel = (id: LogicSectionId): string =>
  LOGIC_SECTIONS.find((section) => section.id === id)?.label ?? id;

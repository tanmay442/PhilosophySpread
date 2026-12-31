const BASE_OPTION_CLASSES = [
  'bg-surface-container-lowest',
  'border-outline',
  'hover:border-primary',
  'hover:bg-surface-container-low',
];
const CORRECT_OPTION_CLASSES = ['bg-primary-container', 'border-primary', 'text-secondary', 'font-bold'];
const WRONG_OPTION_CLASSES = ['bg-tertiary-container', 'border-tertiary', 'text-secondary'];
const CORRECT_FEEDBACK_CLASS =
  'mt-4 p-4 text-sm block transition-all duration-300 bg-primary-container text-secondary feedback-container';
const WRONG_FEEDBACK_CLASS =
  'mt-4 p-4 text-sm block transition-all duration-300 bg-tertiary-container text-secondary feedback-container';
const WRONG_FEEDBACK_TEXT =
  'Not quite. Think about the structure and truth of the premises, then try again!';

type QuestionElements = {
  options: HTMLButtonElement[];
  feedback: HTMLElement;
  feedbackContent: HTMLElement;
  explanationHtml: string;
};

type QuestionState = QuestionElements & {
  answered: boolean;
};

function setLetterColor(option: HTMLButtonElement, removedClasses: string[], addedClass: string): void {
  const letter = option.querySelector('.option-letter');
  if (!letter) {
    return;
  }

  letter.classList.remove(...removedClasses);
  letter.classList.add(addedClass);
}

function resetOption(option: HTMLButtonElement): void {
  option.classList.remove(...CORRECT_OPTION_CLASSES, ...WRONG_OPTION_CLASSES);
  option.classList.add(...BASE_OPTION_CLASSES);
  setLetterColor(option, ['text-tertiary'], 'text-primary');
}

function resetOptions(options: HTMLButtonElement[]): void {
  options.forEach(resetOption);
}

function lockOption(option: HTMLButtonElement): void {
  option.disabled = true;
  option.classList.remove('cursor-pointer', 'hover:border-primary', 'hover:bg-surface-container-low');
  option.classList.add('cursor-not-allowed');
}

function applyCorrectAnswer(question: QuestionState, option: HTMLButtonElement): void {
  option.classList.remove(...BASE_OPTION_CLASSES);
  option.classList.add(...CORRECT_OPTION_CLASSES);
  setLetterColor(option, ['text-primary', 'text-tertiary'], 'text-secondary');
  question.feedback.className = CORRECT_FEEDBACK_CLASS;
  question.feedbackContent.innerHTML = question.explanationHtml;
  question.options.forEach(lockOption);
}

function applyWrongAnswer(question: QuestionState, option: HTMLButtonElement): void {
  option.classList.remove(...BASE_OPTION_CLASSES);
  option.classList.add(...WRONG_OPTION_CLASSES);
  setLetterColor(option, ['text-primary'], 'text-tertiary');
  question.feedback.className = WRONG_FEEDBACK_CLASS;
  question.feedbackContent.textContent = WRONG_FEEDBACK_TEXT;
}

function selectOption(question: QuestionState, option: HTMLButtonElement): void {
  if (question.answered) {
    return;
  }

  resetOptions(question.options);
  if (option.getAttribute('data-correct') === 'true') {
    question.answered = true;
    applyCorrectAnswer(question, option);
    return;
  }
  applyWrongAnswer(question, option);
}

function queryQuestionElements(questionBlock: Element): QuestionElements | null {
  const feedback = questionBlock.querySelector<HTMLElement>('.feedback-container');
  const feedbackContent = questionBlock.querySelector<HTMLElement>('.feedback-content');
  const explanationTemplate = questionBlock.querySelector<HTMLElement>('.explanation-template');
  if (!feedback) {
    return null;
  }
  if (!feedbackContent) {
    return null;
  }
  if (!explanationTemplate) {
    return null;
  }

  return {
    options: Array.from(questionBlock.querySelectorAll<HTMLButtonElement>('.option-btn')),
    feedback,
    feedbackContent,
    explanationHtml: explanationTemplate.innerHTML,
  };
}

function bindQuestion(questionBlock: Element): void {
  const elements = queryQuestionElements(questionBlock);
  if (!elements) {
    return;
  }

  const question: QuestionState = { ...elements, answered: false };
  elements.options.forEach((option) => {
    option.addEventListener('click', () => selectOption(question, option));
  });
}

function bindQuizContainer(container: Element): void {
  container.querySelectorAll('.question-block').forEach(bindQuestion);
}

export function initQuizInteractions(root: ParentNode = document): void {
  root.querySelectorAll('.quiz-container').forEach(bindQuizContainer);
}

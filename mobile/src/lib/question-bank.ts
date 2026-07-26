import bank from "../content/question-bank.json";
import type { QuestionBank } from "../types/question-bank";

/** The question content, and the draws that pick from it.
 *
 * A COPY of `web/src/content/question-bank.json`. The web app can't share it —
 * Next's bundler won't import JSON from outside its project root, which is why
 * the file lives under `web/` in the first place — so the two are kept
 * byte-identical instead. If a question is added on one side and not the other,
 * two candidates sitting the same test on different devices get different
 * questions, which is exactly the unfairness the whole pipeline exists to
 * prevent. */
export const questionBank = bank as QuestionBank;

export function pickIcebreakerSet(): string[] {
  const sets = questionBank.icebreakerSets;
  return sets[Math.floor(Math.random() * sets.length)];
}

export function pickSurpriseMePrompt(): string {
  const prompts = questionBank.surpriseMePrompts;
  return prompts[Math.floor(Math.random() * prompts.length)];
}

export function pickDiscussionQuestions(): [string, string] {
  const pool = [...questionBank.discussionTopic.questions];
  const first = pool.splice(Math.floor(Math.random() * pool.length), 1)[0];
  const second = pool[Math.floor(Math.random() * pool.length)];
  return [first, second];
}

export function pickLuckyDrawCard() {
  const cards = questionBank.luckyDrawCards;
  return cards[Math.floor(Math.random() * cards.length)];
}

import bank from "@/content/question-bank.json";
import type { QuestionBank } from "@/types/question-bank";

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

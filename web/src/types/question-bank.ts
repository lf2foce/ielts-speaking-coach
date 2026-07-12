export interface CardTopic {
  label: string;
  prompt: string;
}

export interface DiscussionTopic {
  label: string;
  questions: string[];
}

export interface LuckyDrawCard {
  label: string;
  bullets: string[];
}

export interface QuestionBank {
  warmupQuestions: string[];
  icebreakerSets: string[][];
  surpriseMePrompts: string[];
  cardTopics: CardTopic[];
  discussionTopic: DiscussionTopic;
  luckyDrawCards: LuckyDrawCard[];
}

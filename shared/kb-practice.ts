// How far a person has got with a wiki page, as practice.md records it and the knowledge base page shows it.
export const KB_PRACTICE_STATUSES = ["unread", "read", "tried", "adopted", "dropped"] as const;
export type KbPracticeStatus = (typeof KB_PRACTICE_STATUSES)[number];

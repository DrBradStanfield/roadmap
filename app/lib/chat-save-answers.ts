// Change a saved-chat answer only with the storage it describes in chat-retention.ts
// and chat-purge-cron.server.ts and the guide docs/guides/where-your-data-lives.md.
import type { Retention } from './chat-retention';

export const SAVED_CHAT_BY_RETENTION: Record<Retention, string> = {
  none: "This chat is not kept on our server. Your conversations are saved on this iPhone, beside your record, and left out of its backups. Your question still goes through our server to Anthropic, which writes the answer. The app's privacy notice at drstanfield.com/pages/app-privacy lists what the app sends.",
  'question-rows': "Your health record and tool-page chats are saved in your own storage, not on our server. Our server keeps the text of each chat question for 30 days. If the question is about your health, it also keeps a copy with no end date, to improve the chatbot, after an automatic step tries to remove details that identify you. 'Where your health data lives' lists what it keeps and for how long.",
  transcript: "This chat is stored on our server. Our server keeps its text for up to 30 days after your last message in it. If you are signed in, it is stored under your account. If a question is about your health, our server also keeps a copy with no end date, to improve the chatbot, after an automatic step tries to remove details that identify you. 'Where your health data lives' lists what it keeps and for how long.",
};

// No copy of Discord text is archived.
export const DISCORD_SAVED_CHAT = 'Our server keeps the text of this conversation for up to 30 days after your last message in it. Discord keeps your messages under its own terms.';

export const YOUTUBE_SAVED_CHAT = 'Your comment and this reply are public on YouTube. Our server also keeps a copy of both, with no end date.';

export const savedChatBlock = (answer: string) => `## SAVED-CHAT\n\n${answer}`;

// Use the same adapter as the roadmap store. Keep chat-history.json separate.
// History failures must never break the chat.
import { ChatSession } from '@roadmap/health-core/chat-session';
import type { StorageAdapter } from '@roadmap/health-core/adapter';
import { webRecordHost } from './web-record-host';

export type ChatHistoryStore = ChatSession;
export const ChatHistoryStore = {
  create: (adapter: StorageAdapter): Promise<ChatHistoryStore> => ChatSession.open(webRecordHost(adapter)),
};

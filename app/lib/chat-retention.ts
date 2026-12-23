// 'none' leaves no row. 'question-rows' keeps only the masked question row.
// 'transcript' keeps the conversation and its messages on the server.
import { SAVED_CHAT_BY_RETENTION, savedChatBlock } from './chat-save-answers';

export type Retention = 'none' | 'question-rows' | 'transcript';

export function retentionOf({ app, widget }: { app: boolean; widget: boolean }): Retention {
  if (app) return 'none';
  return widget ? 'question-rows' : 'transcript';
}

export const savedChatOf = (retention: Retention) => savedChatBlock(SAVED_CHAT_BY_RETENTION[retention]);

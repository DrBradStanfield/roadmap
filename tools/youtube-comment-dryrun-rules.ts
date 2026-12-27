export function extractVideoId(input: string): string {
  const patterns = [
    /[?&]v=([a-zA-Z0-9_-]{11})/,
    /youtu\.be\/([a-zA-Z0-9_-]{11})/,
    /youtube\.com\/embed\/([a-zA-Z0-9_-]{11})/,
    /^([a-zA-Z0-9_-]{11})$/,
  ];
  for (const p of patterns) {
    const m = input.match(p);
    if (m) return m[1];
  }
  throw new Error(`Could not extract video ID from: ${input}`);
}

export interface YouTubeComment {
  author: string;
  text: string;
  likes: number;
  replyCount: number;
  publishedAt: string;
}

// The fetched comments carry no channel id, which is what the bot compares, so go by the display name.
export function isOwnName(author: string): boolean {
  return /^Dr\.?\s*Brad\s*Stanfield$/i.test(author.trim());
}

export interface DryRunResult {
  comment: YouTubeComment;
  filtered: boolean;
  classification?: string;
  routerHandles?: string[];
  routerError?: string | null;
  reply?: string;
  replyError?: string;
  willPost: boolean;
  skipReason?: string;
}

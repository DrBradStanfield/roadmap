
const SAFETY_HEADING = /^(#{2,6}) .*\b(?:safety|side effects?|toxicity|interactions?|contraindications?|precautions?|adverse|cautions?|warnings?|pregnancy|special populations?|risk factors?|who should not)\b.*$/gim;

export function safetyBlocks(body: string): string[] {
  const blocks: string[] = [];
  let taken = -1;
  for (const m of body.matchAll(SAFETY_HEADING)) {
    if (m.index! < taken) continue;
    const rest = body.slice(m.index! + m[0].length);
    const next = rest.search(new RegExp(`^#{2,${m[1].length}} `, 'm'));
    taken = m.index! + m[0].length + (next === -1 ? rest.length : next);
    blocks.push(body.slice(m.index!, taken).trim());
  }
  return blocks;
}

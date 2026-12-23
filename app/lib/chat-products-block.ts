// All four cache breakpoints are in use, so the two shared files ride inside this block.
// Every surface gets the same block, answer bank included, so there is one cached base.
// No server imports. tsx loads this module.
export const PRODUCTS_BLOCK_FILES = {
  products: 'docs/products.md',
  // These two files come from the private claude_business repo. Never edit them here.
  writingStyle: 'docs/writing-style.md',
  answerBank: 'docs/chatbot/answer-bank.md',
} as const;

export function productsBlockText(docs: { products: string; writingStyle: string; answerBank: string }): string {
  return [
    docs.products && `## Dr Stanfield's Products\n\n${docs.products}`,
    docs.writingStyle && `## WRITING STYLE (applies to every answer)\n\n${docs.writingStyle}`,
    docs.answerBank && `## ANSWER BANK (approved answers to customer questions)\n\n${docs.answerBank}`,
  ].filter(Boolean).join('\n\n---\n\n');
}

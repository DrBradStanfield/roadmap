import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { parseFrontmatter } from '../app/lib/frontmatter';

const BLOG_DIR = path.join(process.cwd(), 'docs/blog');
const INDEX_PATH = path.join(BLOG_DIR, 'index.json');

interface IndexEntry {
  title: string;
  handle: string;
  url: string;
  // Brand posture cites the microvitamin.com twin when present.
  // Doctor posture and the brand fallback use the drstanfield.com URL.
  commerceUrl?: string;
  tags: string[];
  keywords: string[];
  publishedAt: string;
  type?: 'reference' | 'article' | 'guideline';
  youtube?: string;
  product?: 'microvitamin' | 'microvitamin-plus' | 'sleep';
  summary?: string;
  /** Master handles this post is about. */
  topics?: string[];
  // Set only on a single-subject article. The router may drop it once its masters are up to date.
  router?: 'hidden';
  /** Review date (YYYY-MM-DD) for a master or condition guide. */
  reviewed?: string;
  /** Only for a guideline that is a condition guide. The loader puts it first. */
  kind?: 'condition';
}

const CONTENT_DIRS = [
  path.join(process.cwd(), 'docs/blog'),
  path.join(process.cwd(), 'docs/guideline'),
];

export function indexEntry(handle: string, fm: Record<string, unknown>): IndexEntry {
  const entry: IndexEntry = {
    title: fm.title as string,
    handle,
    url: (fm.url as string) || `https://drstanfield.com/blogs/articles/${handle}`,
    tags: Array.isArray(fm.tags) ? fm.tags : [],
    keywords: Array.isArray(fm.keywords) ? fm.keywords : [],
    publishedAt: (fm.publishedAt as string) || '',
  };

  if (fm.commerceUrl) entry.commerceUrl = fm.commerceUrl as string;
  if (fm.type) entry.type = fm.type as IndexEntry['type'];
  if (fm.youtube) entry.youtube = fm.youtube as string;
  if (fm.product) entry.product = fm.product as IndexEntry['product'];
  if (fm.summary) entry.summary = fm.summary as string;
  if (Array.isArray(fm.topics) && fm.topics.every((t: unknown) => typeof t === 'string')) entry.topics = fm.topics;
  if (fm.router === 'hidden' && (fm.type ?? 'article') === 'article') entry.router = 'hidden';
  else if (fm.router !== undefined) console.warn(`  ⚠ ${handle}: router: ${fm.router} refused (only "hidden", on an article)`);
  if (typeof fm.reviewed === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(fm.reviewed)) entry.reviewed = fm.reviewed;
  if (fm.kind === 'condition' && fm.type === 'guideline') entry.kind = 'condition';
  return entry;
}

function main() {
  const index: IndexEntry[] = [];
  const stats = { blog: 0, guideline: 0 };
  const skipped: string[] = [];

  for (const dir of CONTENT_DIRS) {
    if (!fs.existsSync(dir)) continue;
    const files = fs.readdirSync(dir).filter(f => f.endsWith('.md'));
    const dirName = path.basename(dir);
    console.log(`Found ${files.length} .md files in ${dir}`);

    for (const file of files) {
      const content = fs.readFileSync(path.join(dir, file), 'utf-8');
      const fm = parseFrontmatter(content);
      if (!fm || !fm.title) {
        const why = content.startsWith('\uFEFF') ? 'starts with a byte order mark' : content.startsWith('---\r\n') ? 'has CRLF line endings'
          : fm ? 'has no title' : 'has no frontmatter block';
        console.error(`  ✗ ${file} ${why}: not indexed`);
        skipped.push(file);
        continue;
      }

      index.push(indexEntry(file.replace('.md', ''), fm));
      stats[dirName as keyof typeof stats]++;
    }
  }

  index.sort((a, b) => (b.publishedAt || '').localeCompare(a.publishedAt || ''));

  // Skipped files are left out of the saved index even when the run fails.
  fs.writeFileSync(INDEX_PATH, JSON.stringify(index, null, 2) + '\n');
  console.log(`\nWrote ${index.length} entries to ${INDEX_PATH}`);
  console.log(`  ${stats.blog} blog + ${stats.guideline} guideline`);
  if (skipped.length) {
    console.error(`\n✗ ${skipped.length} file${skipped.length === 1 ? '' : 's'} left out of docs/blog/index.json: ${skipped.join(', ')}. Save as UTF-8 with LF line endings and a title line in the frontmatter, then rerun.`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();

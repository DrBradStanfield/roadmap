const DOI = /10\.\d{4,9}\/[^\s"'<>[\]`|\\]+/g;

/** A publisher's link can add a page name, a version or an article number after the DOI.
 * @param {string} found
 */
function cleanDoi(found) {
  let doi = decodeURIComponent(found.replace(/[?#&].*$/, '').replace(/%(?![\da-f]{2})/gi, '%25')).toLowerCase();
  for (let depth = 0, i = 0; i < doi.length; i++) {
    if (doi[i] === '(') depth++;
    if (doi[i] === ')' && --depth < 0) doi = doi.slice(0, i);
  }
  return doi.replace(/(\/(full|pdf|epdf|abstract|fulltext|html|meta))+$|\.(full|pdf|abstract)$|(?<=^10\.1101\/.*)v\d+$|(?<=^10\.1093\/.*)\/\d{6,}$/, '')
    .replace(/[.,;:*_]+$/, '');
}

/** @param {string} rawLine */
export function doiMatches(rawLine) {
  const line = rawLine.replace(/\\([()_])/g, '$1').replace(/(10\.\d{4,9})%2F/gi, '$1/');
  const matches = Array.from(line.matchAll(DOI), (match) => ({
    index: match.index,
    length: match[0].length,
    doi: cleanDoi(match[0]),
  }));
  return { line, matches };
}

// The page inlines this function's source. Keep it ES5 and self-contained.
// links maps relative target paths to URLs.
export function linkHook(links) {
  var own = function (p) { return Object.prototype.hasOwnProperty.call(links, p); };
  var mapHref = function (href) {
    var i = (href + '#').indexOf('#'), p = href.slice(0, i), d = p;
    try { d = decodeURI(p); } catch (e) {}
    return own(p) ? links[p] + href.slice(i) : own(d) ? links[d] + href.slice(i) : null;
  };
  return { walkTokens: function (t) {
    if (t.type === 'link') t.href = mapHref(t.href) || t.href;
  } };
}

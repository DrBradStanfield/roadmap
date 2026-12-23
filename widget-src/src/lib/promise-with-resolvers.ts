// pdf.js 4.x calls Promise.withResolvers unguarded. Safari <17.4 and Chrome <119 lack it.
// Use only globals here. The installer's source is prepended to the worker blob.
export function installPromiseWithResolvers(): void {
  const P = Promise as unknown as { withResolvers?: unknown };
  if (typeof P.withResolvers === 'function') return;
  P.withResolvers = function (this: PromiseConstructor) {
    let resolve: unknown, reject: unknown;
    const promise = new this((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
  };
}

export const WITH_RESOLVERS_PREFIX = `(${installPromiseWithResolvers})();\n`;

// On the main thread, this must run before pdfjs-dist loads.
installPromiseWithResolvers();

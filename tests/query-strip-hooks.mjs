// Node ESM resolve hook: the browser app imports local modules with
// `./foo.js?v=1.0.1` cache-busting queries. Node's file loader does not resolve
// those specifiers to the on-disk file, so strip the query for test runs only.
export async function resolve(specifier, context, nextResolve) {
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && specifier.includes('?')) {
    const clean = specifier.split('?', 1)[0];
    return nextResolve(clean, context);
  }
  return nextResolve(specifier, context);
}

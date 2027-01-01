import { join, relative, sep } from 'node:path';
import ts from 'typescript';
import { ROOT, isProductionPath, sorted } from './file-size-baseline.mjs';

function countProject(config, folder, counts) {
  const host = {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic(error) {
      throw new Error(ts.flattenDiagnosticMessageText(error.messageText, '\n'));
    },
  };
  const project = ts.getParsedCommandLineOfConfigFile(join(ROOT, config), { noEmit: true, exactOptionalPropertyTypes: true }, host);
  if (project.errors.length) host.onUnRecoverableConfigFileDiagnostic(project.errors[0]);
  const prefix = join(ROOT, folder) + sep;
  const path = file => relative(ROOT, file).split(sep).join('/');
  const shipping = file => file.startsWith(prefix) && path(file) !== 'ios/engine/golden.ts' && isProductionPath(path(file));
  const roots = project.fileNames.filter(shipping);
  if (!roots.length) throw new Error(`No shipping files in ${folder}`);
  const program = ts.createProgram(roots, project.options);
  for (const source of program.getSourceFiles()) {
    if (!shipping(source.fileName)) continue;
    const count = program.getSemanticDiagnostics(source).length;
    if (count) counts[path(source.fileName)] = count;
  }
}

export function optionalCounts() {
  const counts = {};
  countProject('packages/health-core/tsconfig.json', 'packages/health-core/src', counts);
  countProject('tsconfig.engine.json', 'ios/engine', counts);
  return sorted(counts);
}

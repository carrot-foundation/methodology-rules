const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const buildPath = process.argv[2];

function dependenciesAt(file, field) {
  const pkg = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)) {
    throw new TypeError(`Expected a package object in ${file}`);
  }
  const dependencies = pkg[field] ?? {};
  if (typeof dependencies !== 'object' || Array.isArray(dependencies)) {
    throw new TypeError(`Expected ${field} to be an object in ${file}`);
  }
  return Object.keys(dependencies);
}

function getModuleReference(node) {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
    return node.moduleSpecifier;
  }

  if (ts.isCallExpression(node)) {
    const callee = node.expression;
    const directRequire = ts.isIdentifier(callee) && callee.text === 'require';
    const requireProperty =
      ts.isPropertyAccessExpression(callee) &&
      ts.isIdentifier(callee.expression) &&
      ((callee.expression.text === 'require' &&
        callee.name.text === 'resolve') ||
        (callee.expression.text === 'module' &&
          callee.name.text === 'require'));

    if (
      directRequire ||
      requireProperty ||
      callee.kind === ts.SyntaxKind.ImportKeyword
    ) {
      return node.arguments[0];
    }
  }

  return undefined;
}

function externalModules(file) {
  const source = ts.createSourceFile(
    file,
    fs.readFileSync(file, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.JS,
  );
  if (source.parseDiagnostics.length > 0) {
    throw new Error(
      `Invalid Lambda bundle ${file}: ${ts.flattenDiagnosticMessageText(source.parseDiagnostics[0].messageText, '\n')}`,
    );
  }

  const references = new Set();

  function walk(node) {
    const specifier = getModuleReference(node);
    if (specifier && ts.isStringLiteralLike(specifier)) {
      const match = /^(?:@[^/]+\/)?[^/]+/.exec(specifier.text);
      if (match) references.add(match[0]);
    }

    ts.forEachChild(node, walk);
  }

  walk(source);
  return references;
}

try {
  if (!buildPath) throw new Error('Expected the Lambda build directory');

  const rootPkg = path.join(__dirname, '../package.json');
  const runtimeDependencies = new Set(dependenciesAt(rootPkg, 'dependencies'));
  const developmentOnly = dependenciesAt(rootPkg, 'devDependencies').filter(
    (dependency) => !runtimeDependencies.has(dependency),
  );
  const declared = new Set(
    dependenciesAt(path.join(buildPath, 'package.json'), 'dependencies'),
  );
  const main = 'main.js';
  const chunks = fs
    .globSync(['**/*.js', '**/*.cjs', '**/*.mjs'], {
      cwd: buildPath,
      exclude: ['node_modules/**', 'node_modules'],
    })
    .filter((file) => file !== main);
  const bundle = new Set(
    [main, ...chunks].flatMap((file) => [
      ...externalModules(path.join(buildPath, file)),
    ]),
  );
  const leaked = developmentOnly.filter(
    (dependency) =>
      declared.has(dependency) ||
      bundle.has(dependency) ||
      fs.lstatSync(path.join(buildPath, 'node_modules', dependency), {
        throwIfNoEntry: false,
      }) !== undefined,
  );

  if (leaked.length > 0) {
    console.error(
      `devDependencies leaked into Lambda package:\n${leaked.join('\n')}`,
    );
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`Unable to verify Lambda package: ${error.message}`);
  process.exitCode = 1;
}

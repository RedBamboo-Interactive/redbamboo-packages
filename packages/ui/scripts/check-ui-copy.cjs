const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const textProps = new Set(('aria-label aria-description title label ariaLabel description hint placeholder alt emptyText emptyLabel caption subtitle tooltip confirmLabel cancelLabel buttonText errorMessage loadingText heading searchPlaceholder headingText loadingLabel selectLabel text').split(' '));
const copyName = /^(?:[A-Za-z0-9_]*(?:Label|Description|Placeholder|Tooltip|Heading|Title|Hint|Message|Caption|EmptyText)|label|description|hint|placeholder|subtitle|tooltip|caption|heading|ariaLabel|text|title)$/;
const copy = value => /[A-Za-zÀ-ÿ]/.test(value) && !/^(?:https?:|#|[/@]|[A-Z]{2,9}$|ph-|data:|[a-z]+-[a-z0-9-]+$)/.test(value) && !['English','Français','RedLeaf','Nova','Leaf','Code','RedCompute','GitHub','Google','Anthropic','Discord','OpenAI','Windows','Linux','macOS','Cozy','Enter','Escape'].includes(value);
const collapse = value => value.replace(/\s+/g, ' ').trim();
function inventory(file, input) {
  const ast = ts.createSourceFile(file, input, ts.ScriptTarget.Latest, true);
  const results = [];
  function add(node, value, kind) {
    if (!copy(value)) return;
    const start = ts.isJsxText(node) ? node.getFullStart() : node.getStart(ast);
    const line = ast.getLineAndCharacterOfPosition(start).line + 1;
    results.push({ line, value, kind, start, end: node.end, node });
  }
  function visit(node) {
    if (ts.isJsxText(node)) {
      add(node, collapse(node.text), 'jsx');
    } else if (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node)) {
      let p = node.parent;
      for (let parent = p; parent && (ts.isConditionalExpression(parent) || ts.isParenthesizedExpression(parent) ||
           (ts.isBinaryExpression(parent) && [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.AmpersandAmpersandToken].includes(parent.operatorToken.kind))); parent = parent.parent) p = parent.parent;
      const value = ts.isTemplateExpression(node) ? node.head.text + node.templateSpans.map((span,i) => '{v'+i+'}'+span.literal.text).join('') : node.text;
      if (ts.isJsxAttribute(p) && textProps.has(p.name.getText(ast))) add(node,value,'attr');
      else if (ts.isJsxExpression(p) && ts.isJsxAttribute(p.parent) && textProps.has(p.parent.name.getText(ast))) add(node,value,'expr');
      else if (ts.isJsxExpression(p) && (ts.isJsxElement(p.parent) || ts.isJsxFragment(p.parent))) add(node,value,'expr');
      else if (ts.isPropertyAssignment(p) && p.initializer === node && copyName.test(p.name.getText(ast))) add(node,value,'prop');
      else if (ts.isCallExpression(p) && p.arguments[0] === node && /(?:^|\.)(?:toast|setError|setNotice|alert|confirm|addToast|showError|setStatusMessage)(?:\.\w+)?$/.test(p.expression.getText(ast))) add(node,value,'call');
    }
    ts.forEachChild(node,visit);
  }
  visit(ast);
  return results;
}


function occurrences(root, scopes) {
  function sources(relative) {
    const absolute = path.join(root, relative);
    const stat = fs.lstatSync(absolute);
    if (stat.isSymbolicLink()) return [];
    if (stat.isDirectory()) {
      return fs.readdirSync(absolute).sort().flatMap(name =>
        name === "node_modules" || name === "dist" || name.startsWith(".") ? [] : sources(path.posix.join(relative, name)));
    }
    return /\.(?:ts|tsx)$/.test(relative) && !/\.(?:test|spec|d)\.[tj]sx?$/.test(relative) ? [relative] : [];
  }

  return [...new Set(scopes.flatMap(sources))].flatMap(file =>
    inventory(file, fs.readFileSync(path.join(root, file), "utf8")).map(({ line, value, kind }) =>
      ({ file, line, value, kind })));
}

function exceptions(occurrences) {
  const counts = Object.create(null);
  for (const { file, kind, value } of occurrences) {
    const allowed = counts[file] ??= Object.create(null);
    const key = kind + ": " + value;
    allowed[key] = (allowed[key] ?? 0) + 1;
  }
  return counts;
}

function checkUiCopy(root = process.cwd()) {
  const config = JSON.parse(fs.readFileSync(path.join(root, "localization-guard.json"), "utf8"));
  const allowed = config.existing;
  const failures = [];
  for (const { file, line, value, kind } of occurrences(root, config.scopes)) {
    const key = kind + ": " + value;
    if (allowed[file]?.[key] > 0) allowed[file][key]--;
    else failures.push(file + ":" + line + ": " + value);
  }
  if (failures.length) {
    console.error(failures.join("\n"));
    console.error("Put new UI copy in the English and French catalogues. Use « vous » when addressing the reader.");
    process.exitCode = 1;
  }
}

module.exports = { checkUiCopy, exceptions, occurrences };

import { posix } from "node:path";
import ts from "typescript";

export interface PurityViolation {
  readonly file: string;
  readonly line: number;
  readonly rule: string;
  readonly message: string;
}

const FORBIDDEN_GLOBALS = new Set([
  "globalThis",
  "window",
  "self",
  "global",
  "process",
  "fetch",
  "XMLHttpRequest",
  "WebSocket",
  "setTimeout",
  "setInterval",
  "setImmediate",
  "clearTimeout",
  "clearInterval",
  "clearImmediate",
  "setTimeout",
  "performance",
  "crypto",
  "require",
  "eval",
  "Function",
]);

function unwrapExpression(node: ts.Node): ts.Node {
  let current = node;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isNonNullExpression(current) ||
    ts.isTypeAssertionExpression(current) ||
    (typeof ts.isSatisfiesExpression === "function" && ts.isSatisfiesExpression(current))
  ) {
    current = current.expression;
  }
  return current;
}

function constantString(node: ts.Node): string | null {
  const expression = unwrapExpression(node);
  if (ts.isStringLiteral(expression) || ts.isNoSubstitutionTemplateLiteral(expression)) {
    return expression.text;
  }
  if (ts.isTemplateExpression(expression)) {
    let value = expression.head.text;
    for (const span of expression.templateSpans) {
      const inner = constantString(span.expression);
      if (inner === null) {
        return null;
      }
      value += inner + span.literal.text;
    }
    return value;
  }
  if (ts.isBinaryExpression(expression) && expression.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = constantString(expression.left);
    const right = constantString(expression.right);
    if (left !== null && right !== null) {
      return left + right;
    }
  }
  return null;
}

function isInsideCore(filePath: string, specifier: string): boolean {
  const normalizedFile = filePath.replace(/\\/g, "/");
  const dir = posix.dirname(normalizedFile);
  const resolved = posix.normalize(posix.join(dir, specifier));
  return resolved === "core" || resolved.startsWith("core/");
}

function isAllowedDateUse(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (!parent || !ts.isNewExpression(parent) || parent.expression !== node) {
    return false;
  }
  const args = parent.arguments;
  if (!args || args.length < 1) {
    return false;
  }
  return !args.some((arg) => ts.isSpreadElement(arg));
}

/** Math may only appear as `Math.name`; aliasing, passing or destructuring it could hide Math.random. */
function isAllowedMathUse(node: ts.Identifier): boolean {
  const { parent } = node;
  return ts.isPropertyAccessExpression(parent) && parent.expression === node;
}

/**
 * Checks one core/ source file with the TypeScript AST. Returns violations;
 * empty means the file obeys the purity rules.
 */
export function findPurityViolations(sourceText: string, filePath: string): PurityViolation[] {
  const normalizedPath = filePath.replace(/\\/g, "/");
  const scriptKind = normalizedPath.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(
    normalizedPath,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    scriptKind,
  );
  const violations: PurityViolation[] = [];

  const add = (node: ts.Node, rule: string, message: string): void => {
    const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
    violations.push({ file: normalizedPath, line: line + 1, rule, message });
  };

  const checkImportSpecifier = (node: ts.Node, specifier: string): void => {
    if (specifier.includes("\\")) {
      add(node, "import-path", "core/ imports must use forward-slash relative paths");
      return;
    }
    if (!specifier.startsWith("./") && !specifier.startsWith("../")) {
      add(node, "import-path", `core/ imports must be static and relative; got "${specifier}"`);
      return;
    }
    if (!isInsideCore(normalizedPath, specifier)) {
      add(node, "import-path", `core/ import "${specifier}" resolves outside core/`);
    }
  };

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) {
      const specifier = node.moduleSpecifier;
      if (ts.isStringLiteral(specifier) || ts.isNoSubstitutionTemplateLiteral(specifier)) {
        checkImportSpecifier(node, specifier.text);
      } else {
        add(node, "import-path", "core/ imports must use a string literal specifier");
      }
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
      const specifier = node.moduleSpecifier;
      if (ts.isStringLiteral(specifier) || ts.isNoSubstitutionTemplateLiteral(specifier)) {
        checkImportSpecifier(node, specifier.text);
      } else {
        add(node, "import-path", "core/ re-exports must use a string literal specifier");
      }
    } else if (ts.isImportEqualsDeclaration(node)) {
      add(node, "import-path", "core/ must not use import = require(...)");
    } else if (ts.isCallExpression(node)) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        add(node, "dynamic-import", "core/ must not use dynamic import()");
      }
    } else if (ts.isMetaProperty(node) && node.keywordToken === ts.SyntaxKind.ImportKeyword) {
      add(node, "dynamic-import", "core/ must not use import.meta");
    } else if (ts.isNewExpression(node)) {
      const callee = unwrapExpression(node.expression);
      if (ts.isIdentifier(callee) && callee.text === "Function") {
        add(node, "forbidden-global", "core/ must not use Function");
      }
    }

    if (ts.isIdentifier(node)) {
      if (node.text === "Date") {
        if (!isAllowedDateUse(node)) {
          add(node, "forbidden-global", "Date is not allowed in core/ except new Date(arg)");
        }
      } else if (FORBIDDEN_GLOBALS.has(node.text)) {
        add(node, "forbidden-global", `core/ must not use ${node.text}`);
      } else if (node.text === "Math" && !isAllowedMathUse(node)) {
        add(node, "math-alias", "core/ must not alias or pass Math; call allowed Math methods directly");
      }
    }

    if (ts.isPropertyAccessExpression(node)) {
      const object = unwrapExpression(node.expression);
      if (ts.isIdentifier(object) && object.text === "Math" && node.name.text === "random") {
        add(node, "math-random", "core/ must not use Math.random in dot form");
      }
    }

    if (ts.isElementAccessExpression(node)) {
      const object = unwrapExpression(node.expression);
      if (ts.isIdentifier(object) && object.text === "Math") {
        const property = constantString(node.argumentExpression);
        if (property === null) {
          add(node, "math-random", "core/ must not use computed Math[...] access");
        } else if (property === "random") {
          add(node, "math-random", "core/ must not use Math.random in bracket form");
        }
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return violations;
}

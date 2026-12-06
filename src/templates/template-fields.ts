import Handlebars from 'handlebars';
// Handlebars declares its AST types in the global `hbs` namespace.
import AST = hbs.AST;

/**
 * A value a template reads. `text` is an escaped `{{value}}`, `html` a raw
 * `{{{value}}}`, `boolean` only drives `{{#if}}`/`{{#unless}}`, `object` a
 * `{{#with}}` or dotted path, `list` an `{{#each}}` (its `fields` describe one
 * item; none means a list of plain values).
 */
export interface TemplateField {
  name: string;
  type: 'text' | 'html' | 'boolean' | 'object' | 'list';
  fields?: TemplateField[];
}

type Kind = TemplateField['type'];

interface Node {
  kind: Kind;
  children: Map<string, Node>;
}

const node = (kind: Kind): Node => ({ kind, children: new Map() });

/** A stronger use wins: something printed, then iterated, beats an `#if`. */
const RANK: Record<Kind, number> = {
  boolean: 0,
  text: 1,
  html: 2,
  object: 3,
  list: 4,
};

/** Built-in helpers that are not data, even when written without arguments. */
const BUILT_INS = new Set(['if', 'unless', 'each', 'with', 'lookup', 'log']);

/**
 * Reads the template and lists the values it uses, so a form can ask for
 * them. Best effort: custom helpers and partials can hide fields from it.
 * Throws Handlebars' parse error for a broken template.
 */
export function templateFields(source: string): TemplateField[] {
  const ast = Handlebars.parse(source);
  const root = node('object');
  walkProgram(ast, [root]);
  return toFields(root);
}

/** Example data in the shape `templateFields` describes. */
export function sampleData(fields: TemplateField[]): Record<string, unknown> {
  return Object.fromEntries(fields.map((f) => [f.name, sampleValue(f)]));
}

function sampleValue(field: TemplateField): unknown {
  switch (field.type) {
    case 'boolean':
      return true;
    case 'object':
      return sampleData(field.fields ?? []);
    case 'list':
      return field.fields?.length
        ? [sampleData(field.fields)]
        : [field.name.replace(/s$/, '')];
    default:
      return field.name;
  }
}

function toFields(parent: Node): TemplateField[] {
  return [...parent.children].map(([name, child]) => {
    const fields = toFields(child);
    // A path read with dots is an object, whatever else it was used as.
    const type = fields.length && child.kind !== 'list' ? 'object' : child.kind;
    return fields.length ? { name, type, fields } : { name, type };
  });
}

/** `stack` holds the context nodes: the last one is `this`. */
function walkProgram(program: AST.Program | undefined, stack: Node[]) {
  for (const statement of program?.body ?? []) walk(statement, stack);
}

function walk(statement: AST.Statement, stack: Node[]) {
  switch (statement.type) {
    case 'MustacheStatement': {
      const m = statement as AST.MustacheStatement;
      if (isVariable(m)) {
        use(m.path as AST.PathExpression, stack, m.escaped ? 'text' : 'html');
      } else {
        params(m, stack);
      }
      return;
    }
    case 'BlockStatement': {
      const b = statement as AST.BlockStatement;
      block(b, stack);
      return;
    }
    case 'PartialStatement':
    case 'PartialBlockStatement':
      params(statement as AST.PartialStatement, stack);
      return;
  }
}

function block(b: AST.BlockStatement, stack: Node[]) {
  const helper = b.path.type === 'PathExpression' ? b.path.original : '';
  const [first] = b.params;
  const target =
    first?.type === 'PathExpression'
      ? (first as AST.PathExpression)
      : undefined;

  if ((helper === 'each' || helper === 'with') && target) {
    const inner = use(target, stack, helper === 'each' ? 'list' : 'object');
    params({ params: b.params.slice(1), hash: b.hash }, stack);
    walkProgram(b.program, inner ? [...stack, inner] : stack);
    walkProgram(b.inverse, stack);
    return;
  }
  if (helper === 'if' || helper === 'unless') {
    if (target) use(target, stack, 'boolean');
    walkProgram(b.program, stack);
    walkProgram(b.inverse, stack);
    return;
  }
  if (!b.params.length && !b.hash && b.path.type === 'PathExpression') {
    // `{{#section}}...{{/section}}`, Mustache style: a list or an object.
    const inner = use(b.path as AST.PathExpression, stack, 'object');
    walkProgram(b.program, inner ? [...stack, inner] : stack);
    walkProgram(b.inverse, stack);
    return;
  }
  // Any other block helper: its arguments are data, its body keeps `this`.
  params(b, stack);
  walkProgram(b.program, stack);
  walkProgram(b.inverse, stack);
}

function isVariable(m: AST.MustacheStatement) {
  return (
    m.path.type === 'PathExpression' &&
    !m.params.length &&
    !m.hash &&
    !BUILT_INS.has((m.path as AST.PathExpression).original)
  );
}

/** Helper arguments and hash values, including nested sub-expressions. */
function params(
  call: { params: AST.Expression[]; hash?: AST.Hash },
  stack: Node[],
) {
  const values = [
    ...call.params,
    ...(call.hash?.pairs.map((p) => p.value) ?? []),
  ];
  for (const value of values) {
    if (value.type === 'PathExpression') {
      use(value as AST.PathExpression, stack, 'text');
    } else if (value.type === 'SubExpression') {
      params(value as AST.SubExpression, stack);
    }
  }
}

/**
 * Records the path in the right context and returns its node, or nothing
 * for `this`, `@index` and other data variables.
 */
function use(
  path: AST.PathExpression,
  stack: Node[],
  kind: Kind,
): Node | undefined {
  if (path.data) {
    // `@root.a.b` is data from the top; `@index`, `@key` are not.
    if (path.parts[0] !== 'root' || path.parts.length < 2) return undefined;
    return record(stack[0], path.parts.slice(1), kind);
  }
  const depth = Math.max(0, stack.length - 1 - path.depth);
  if (!path.parts.length) {
    // `{{this}}`: the current item is a plain value, nothing to record.
    return undefined;
  }
  return record(stack[depth], path.parts, kind);
}

function record(parent: Node, parts: string[], kind: Kind): Node {
  let current = parent;
  parts.forEach((part, i) => {
    const last = i === parts.length - 1;
    const want: Kind = last ? kind : 'object';
    let child = current.children.get(part);
    if (!child) {
      child = node(want);
      current.children.set(part, child);
    } else if (RANK[want] > RANK[child.kind]) {
      child.kind = want;
    }
    current = child;
  });
  return current;
}

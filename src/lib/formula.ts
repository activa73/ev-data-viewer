export class FormulaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FormulaError';
  }
}

export interface FormulaContext {
  /** Valeur brute décimale de la ligne. */
  raw: number | null;
  /** Valeur brute hexadécimale (même entier que raw, fournie comme alias explicite). */
  hex: number | null;
  /** Contenu hexadécimal de `data` (octets), utilisé par `byte(n)`. */
  dataHex?: string | null;
}

export type FormulaResult =
  | { ok: true; value: number | null }
  | { ok: false; error: string };

type Token =
  | { type: 'number'; value: number }
  | { type: 'ident'; value: string }
  | { type: 'op'; value: string }
  | { type: 'end' };

type Node =
  | { type: 'number'; value: number }
  | { type: 'variable'; name: string }
  | { type: 'unary'; op: string; operand: Node }
  | { type: 'binary'; op: string; left: Node; right: Node }
  | { type: 'call'; name: string; args: Node[] };

class MissingInputError extends Error {}

const VARIABLES: Record<string, 'raw' | 'hex'> = {
  raw: 'raw',
  brut: 'raw',
  valeur_brute: 'raw',
  hex: 'hex',
  hexa: 'hex',
};

interface EvalState {
  context: FormulaContext;
  bytesResolved: boolean;
  bytes: number[] | null;
}

interface FunctionDef {
  minArgs: number;
  maxArgs: number;
  fn: (args: number[], state: EvalState) => number;
}

function bytesFromHex(dataHex: string | null | undefined): number[] | null {
  if (dataHex == null) return null;
  const cleaned = dataHex.trim().replace(/^0x/i, '').replace(/\s+/g, '');
  if (cleaned === '' || !/^[0-9a-fA-F]+$/.test(cleaned)) return null;
  const padded = cleaned.length % 2 === 0 ? cleaned : `0${cleaned}`;
  const bytes: number[] = [];
  for (let index = 0; index < padded.length; index += 2) {
    bytes.push(Number.parseInt(padded.slice(index, index + 2), 16));
  }
  return bytes;
}

/** Vrai si `data` ne contient que des octets 0xFF (valeur sentinelle classique). */
export function isSentinelDataHex(dataHex: string | null | undefined): boolean {
  const bytes = bytesFromHex(dataHex);
  return bytes !== null && bytes.length > 0 && bytes.every((byte) => byte === 0xff);
}

function bytesFromRaw(raw: number | null): number[] | null {
  if (raw == null || !Number.isFinite(raw) || raw < 0) return null;
  let value = Math.trunc(raw);
  if (value === 0) return [0];
  const bytes: number[] = [];
  while (value > 0 && bytes.length < 8) {
    bytes.unshift(value % 256);
    value = Math.floor(value / 256);
  }
  return bytes;
}

function resolveBytes(state: EvalState): number[] | null {
  if (state.bytesResolved) return state.bytes;
  state.bytesResolved = true;
  state.bytes = bytesFromHex(state.context.dataHex) ?? bytesFromRaw(state.context.raw);
  return state.bytes;
}

const byteAccessor: FunctionDef = {
  minArgs: 1,
  maxArgs: 1,
  fn: ([index], state) => {
    const bytes = resolveBytes(state);
    if (!bytes) throw new MissingInputError();
    const position = Math.trunc(index);
    if (position < 0 || position >= bytes.length) {
      throw new FormulaError(`Octet ${position + 1} absent des données.`);
    }
    return bytes[position];
  },
};

const FUNCTIONS: Record<string, FunctionDef> = {
  byte: byteAccessor,
  raw: byteAccessor,
  signed8: {
    minArgs: 1,
    maxArgs: 1,
    fn: ([value]) => {
      const octet = Math.trunc(value) & 0xff;
      return octet >= 0x80 ? octet - 0x100 : octet;
    },
  },
  signed16: {
    minArgs: 1,
    maxArgs: 1,
    fn: ([value]) => {
      const word = Math.trunc(value) & 0xffff;
      return word >= 0x8000 ? word - 0x10000 : word;
    },
  },
  signed32: {
    minArgs: 1,
    maxArgs: 1,
    fn: ([value]) => Math.trunc(value) | 0,
  },
  float32: {
    minArgs: 4,
    maxArgs: 4,
    fn: ([a, b, c, d]) => {
      const view = new DataView(new ArrayBuffer(4));
      view.setUint8(0, Math.trunc(a) & 0xff);
      view.setUint8(1, Math.trunc(b) & 0xff);
      view.setUint8(2, Math.trunc(c) & 0xff);
      view.setUint8(3, Math.trunc(d) & 0xff);
      return view.getFloat32(0, false);
    },
  },
  abs: { minArgs: 1, maxArgs: 1, fn: ([x]) => Math.abs(x) },
  round: {
    minArgs: 1,
    maxArgs: 2,
    fn: ([x, digits]) => {
      const d = digits == null ? 0 : Math.trunc(digits);
      const factor = 10 ** d;
      return Math.round(x * factor) / factor;
    },
  },
  floor: { minArgs: 1, maxArgs: 1, fn: ([x]) => Math.floor(x) },
  ceil: { minArgs: 1, maxArgs: 1, fn: ([x]) => Math.ceil(x) },
  trunc: { minArgs: 1, maxArgs: 1, fn: ([x]) => Math.trunc(x) },
  sqrt: { minArgs: 1, maxArgs: 1, fn: ([x]) => Math.sqrt(x) },
  sign: { minArgs: 1, maxArgs: 1, fn: ([x]) => Math.sign(x) },
  min: { minArgs: 1, maxArgs: Number.POSITIVE_INFINITY, fn: (args) => Math.min(...args) },
  max: { minArgs: 1, maxArgs: Number.POSITIVE_INFINITY, fn: (args) => Math.max(...args) },
  clamp: { minArgs: 3, maxArgs: 3, fn: ([x, lo, hi]) => Math.min(hi, Math.max(lo, x)) },
  pow: { minArgs: 2, maxArgs: 2, fn: ([x, y]) => x ** y },
};

function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let index = 0;
  while (index < input.length) {
    const char = input[index];
    if (/\s/.test(char)) {
      index++;
      continue;
    }
    if (char === '0' && (input[index + 1] === 'x' || input[index + 1] === 'X')) {
      let end = index + 2;
      while (end < input.length && /[0-9a-fA-F]/.test(input[end])) end++;
      if (end === index + 2) {
        throw new FormulaError('Nombre hexadécimal incomplet après « 0x ».');
      }
      const text = input.slice(index + 2, end);
      const value = Number.parseInt(text, 16);
      if (!Number.isFinite(value)) throw new FormulaError(`Nombre hexadécimal invalide : 0x${text}`);
      tokens.push({ type: 'number', value });
      index = end;
      continue;
    }
    if (/[0-9.]/.test(char)) {
      const match = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(input.slice(index));
      if (!match) throw new FormulaError(`Nombre invalide à la position ${index + 1}.`);
      const value = Number(match[0]);
      if (!Number.isFinite(value)) throw new FormulaError(`Nombre invalide : ${match[0]}`);
      tokens.push({ type: 'number', value });
      index += match[0].length;
      continue;
    }
    if (/[a-zA-Z_]/.test(char)) {
      let end = index + 1;
      while (end < input.length && /[a-zA-Z0-9_]/.test(input[end])) end++;
      tokens.push({ type: 'ident', value: input.slice(index, end).toLowerCase() });
      index = end;
      continue;
    }
    const two = input.slice(index, index + 2);
    if (two === '**' || two === '<<' || two === '>>') {
      tokens.push({ type: 'op', value: two });
      index += 2;
      continue;
    }
    if ('+-*/%&|^~(),'.includes(char)) {
      tokens.push({ type: 'op', value: char });
      index++;
      continue;
    }
    throw new FormulaError(`Caractère non reconnu : « ${char} ».`);
  }
  tokens.push({ type: 'end' });
  return tokens;
}

class Parser {
  private position = 0;

  constructor(private readonly tokens: Token[]) {}

  parse(): Node {
    if (this.peek().type === 'end') throw new FormulaError('Formule vide.');
    const node = this.parseBitOr();
    const token = this.peek();
    if (token.type !== 'end') {
      if (token.type === 'op') throw new FormulaError(`Symbole inattendu : « ${token.value} ».`);
      throw new FormulaError('Terme inattendu en fin de formule.');
    }
    return node;
  }

  private peek(): Token {
    return this.tokens[this.position];
  }

  private matchOp(op: string): boolean {
    const token = this.peek();
    if (token.type === 'op' && token.value === op) {
      this.position++;
      return true;
    }
    return false;
  }

  private expectOp(op: string): void {
    if (!this.matchOp(op)) throw new FormulaError(`Symbole « ${op} » attendu.`);
  }

  private parseBitOr(): Node {
    let left = this.parseBitXor();
    while (this.matchOp('|')) {
      left = { type: 'binary', op: '|', left, right: this.parseBitXor() };
    }
    return left;
  }

  private parseBitXor(): Node {
    let left = this.parseBitAnd();
    while (this.matchOp('^')) {
      left = { type: 'binary', op: '^', left, right: this.parseBitAnd() };
    }
    return left;
  }

  private parseBitAnd(): Node {
    let left = this.parseShift();
    while (this.matchOp('&')) {
      left = { type: 'binary', op: '&', left, right: this.parseShift() };
    }
    return left;
  }

  private parseShift(): Node {
    let left = this.parseAdditive();
    while (true) {
      if (this.matchOp('<<')) left = { type: 'binary', op: '<<', left, right: this.parseAdditive() };
      else if (this.matchOp('>>')) left = { type: 'binary', op: '>>', left, right: this.parseAdditive() };
      else return left;
    }
  }

  private parseAdditive(): Node {
    let left = this.parseMultiplicative();
    while (true) {
      if (this.matchOp('+')) left = { type: 'binary', op: '+', left, right: this.parseMultiplicative() };
      else if (this.matchOp('-')) left = { type: 'binary', op: '-', left, right: this.parseMultiplicative() };
      else return left;
    }
  }

  private parseMultiplicative(): Node {
    let left = this.parseUnary();
    while (true) {
      if (this.matchOp('*')) left = { type: 'binary', op: '*', left, right: this.parseUnary() };
      else if (this.matchOp('/')) left = { type: 'binary', op: '/', left, right: this.parseUnary() };
      else if (this.matchOp('%')) left = { type: 'binary', op: '%', left, right: this.parseUnary() };
      else return left;
    }
  }

  private parseUnary(): Node {
    if (this.matchOp('+')) return { type: 'unary', op: '+', operand: this.parseUnary() };
    if (this.matchOp('-')) return { type: 'unary', op: '-', operand: this.parseUnary() };
    if (this.matchOp('~')) return { type: 'unary', op: '~', operand: this.parseUnary() };
    return this.parsePower();
  }

  private parsePower(): Node {
    const base = this.parsePrimary();
    if (this.matchOp('**')) {
      return { type: 'binary', op: '**', left: base, right: this.parseUnary() };
    }
    return base;
  }

  private parsePrimary(): Node {
    const token = this.tokens[this.position++];
    if (token.type === 'number') return { type: 'number', value: token.value };
    if (token.type === 'ident') {
      if (this.matchOp('(')) {
        const args: Node[] = [];
        if (!this.matchOp(')')) {
          args.push(this.parseBitOr());
          while (this.matchOp(',')) args.push(this.parseBitOr());
          this.expectOp(')');
        }
        return { type: 'call', name: token.value, args };
      }
      return { type: 'variable', name: token.value };
    }
    if (token.type === 'op' && token.value === '(') {
      const node = this.parseBitOr();
      this.expectOp(')');
      return node;
    }
    if (token.type === 'end') throw new FormulaError('Formule incomplète.');
    throw new FormulaError(`Terme inattendu : « ${token.value} ».`);
  }
}

function evaluateNode(node: Node, state: EvalState): number {
  switch (node.type) {
    case 'number':
      return node.value;
    case 'variable': {
      const target = VARIABLES[node.name];
      if (!target) throw new FormulaError(`Variable inconnue : « ${node.name} ».`);
      const value = state.context[target];
      if (value == null) throw new MissingInputError();
      return value;
    }
    case 'unary': {
      const value = evaluateNode(node.operand, state);
      if (node.op === '-') return -value;
      if (node.op === '~') return ~value;
      return value;
    }
    case 'binary': {
      const left = evaluateNode(node.left, state);
      const right = evaluateNode(node.right, state);
      switch (node.op) {
        case '+':
          return left + right;
        case '-':
          return left - right;
        case '*':
          return left * right;
        case '/':
          if (right === 0) throw new FormulaError('Division par zéro.');
          return left / right;
        case '%':
          if (right === 0) throw new FormulaError('Division par zéro.');
          return left % right;
        case '**':
          return left ** right;
        case '&':
          return left & right;
        case '|':
          return left | right;
        case '^':
          return left ^ right;
        case '<<':
          return left << right;
        case '>>':
          return left >> right;
        default:
          throw new FormulaError(`Opérateur inconnu : « ${node.op} ».`);
      }
    }
    case 'call': {
      const def = FUNCTIONS[node.name];
      if (!def) throw new FormulaError(`Fonction inconnue : « ${node.name} ».`);
      if (node.args.length < def.minArgs || node.args.length > def.maxArgs) {
        throw new FormulaError(
          `Nombre d'arguments invalide pour ${node.name}() (attendu : ${def.minArgs}` +
            (def.maxArgs === def.minArgs ? '' : ` à ${def.maxArgs}`) +
            ').',
        );
      }
      const args = node.args.map((arg) => evaluateNode(arg, state));
      return def.fn(args, state);
    }
  }
}

function parseFormula(expression: string): Node {
  const source = expression.trim();
  if (source.length > 300) throw new FormulaError('Formule trop longue (300 caractères maximum).');
  return new Parser(tokenize(source)).parse();
}

/** Vérifie uniquement la syntaxe et les fonctions d'une formule. Retourne l'erreur ou null. */
export function validateFormula(expression: string): string | null {
  const source = expression.trim();
  if (source === '') return null;
  try {
    const ast = parseFormula(source);
    // Parcours de l'AST pour rejeter les fonctions ou variables inconnues sans évaluer.
    const check = (node: Node): void => {
      switch (node.type) {
        case 'variable':
          if (!VARIABLES[node.name]) throw new FormulaError(`Variable inconnue : « ${node.name} ».`);
          return;
        case 'unary':
          check(node.operand);
          return;
        case 'binary':
          check(node.left);
          check(node.right);
          return;
        case 'call': {
          const def = FUNCTIONS[node.name];
          if (!def) throw new FormulaError(`Fonction inconnue : « ${node.name} ».`);
          if (node.args.length < def.minArgs || node.args.length > def.maxArgs) {
            throw new FormulaError(
              `Nombre d'arguments invalide pour ${node.name}() (attendu : ${def.minArgs}` +
                (def.maxArgs === def.minArgs ? '' : ` à ${def.maxArgs}`) +
                ').',
            );
          }
          for (const arg of node.args) check(arg);
          return;
        }
        default:
          return;
      }
    };
    check(ast);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : 'Formule invalide.';
  }
}

export function evaluateFormula(expression: string, context: FormulaContext): FormulaResult {
  const source = expression.trim();
  if (source === '') return { ok: true, value: null };
  try {
    const ast = parseFormula(source);
    const state: EvalState = { context, bytesResolved: false, bytes: null };
    const value = evaluateNode(ast, state);
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new FormulaError('Résultat non fini (division par zéro ou racine négative ?).');
    }
    return { ok: true, value };
  } catch (error) {
    if (error instanceof MissingInputError) return { ok: true, value: null };
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Formule invalide.',
    };
  }
}

export function formatComputedValue(value: number): string {
  if (!Number.isFinite(value)) return '—';
  const rounded = Math.round(value * 10_000) / 10_000;
  if (Number.isInteger(rounded)) return String(rounded);
  return rounded.toFixed(4).replace(/0+$/, '').replace(/\.$/, '').replace('.', ',');
}

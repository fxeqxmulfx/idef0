/** What the parsers of both languages do with tokens. */
import type { MetaDecl } from './ast.ts';
import { error, Idef0Error, type Span } from './diagnostics.ts';
import type { Token } from './lexer.ts';

/** A token the way error messages name it. */
export function describe(t: Token): string {
  switch (t.kind) {
    case 'eof':
      return 'end of file';
    case 'string':
      return `string "${t.text}"`;
    case 'word':
      return `'${t.text}'`;
    default:
      return `'${t.kind}'`;
  }
}

export class TokenReader {
  private readonly tokens: Token[];
  private pos = 0;

  constructor(tokens: Token[]) {
    this.tokens = tokens;
  }

  protected peek(offset = 0): Token {
    return this.tokens[Math.min(this.pos + offset, this.tokens.length - 1)]!;
  }

  protected next(): Token {
    const t = this.peek();
    if (t.kind !== 'eof') this.pos++;
    return t;
  }

  protected fail(message: string, span: Span, hint?: string): never {
    throw new Idef0Error([error(message, span, hint)]);
  }

  protected isWord(t: Token, words: readonly string[]): boolean {
    return t.kind === 'word' && words.includes(t.text);
  }

  /** A name or label: a string, or a single word without quotes. */
  protected label(what: string, hint?: string): { text: string; span: Span } {
    const t = this.peek();
    if (t.kind === 'string' || t.kind === 'word') {
      this.next();
      return { text: t.text, span: t.span };
    }
    return this.fail(`expected ${what}, found ${describe(t)}`, t.span, hint);
  }

  /** A setting: its key, which is the next token, and its value. */
  protected meta(): MetaDecl {
    const key = this.next();
    const value = this.peek();
    if (value.kind !== 'string' && value.kind !== 'word') {
      this.fail(`expected a value after '${key.text}', found ${describe(value)}`, value.span, `for example: ${key.text} "..."`);
    }
    this.next();
    return { key: key.text, value: value.text, keySpan: key.span, valueSpan: value.span };
  }
}

import { describe, expect, it } from 'vitest';
import { parseCsv } from '../src/lib/csv';

describe('parseCsv', () => {
  it('gère le BOM, les guillemets, les séparateurs échappés et CRLF', () => {
    const rows = parseCsv('\uFEFFa;b;c\r\n1;"x;y";"a""b"\r\n2;3;4\n');
    expect(rows).toEqual([
      ['a', 'b', 'c'],
      ['1', 'x;y', 'a"b'],
      ['2', '3', '4'],
    ]);
  });

  it('ignore les lignes vides et gère les fins de ligne CR', () => {
    const rows = parseCsv('a;b\r\r1;2\r\r');
    expect(rows).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('accepte les retours à la ligne dans un champ entre guillemets', () => {
    const rows = parseCsv('a;b\n"ligne1\nligne2";x\n');
    expect(rows[1][0]).toBe('ligne1\nligne2');
    expect(rows[1][1]).toBe('x');
  });

  it('conserve les champs vides', () => {
    const rows = parseCsv('a;b;c;;\n1;;3;;');
    expect(rows[0]).toEqual(['a', 'b', 'c', '', '']);
    expect(rows[1]).toEqual(['1', '', '3', '', '']);
  });
});

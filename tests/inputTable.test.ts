import { describe, expect, it } from 'vitest';
import {
  filterInputRows,
  inputColumnValues,
  inputSecondaryFileName,
  parseInputTable,
  serializeInputTable,
} from '../src/lib/inputTable';

const SAMPLE = [
  'ecu,request_id,did,length_bytes,status,meaning_fr,decoding_fr',
  'DA,18DA,0100,1,OK,"Température, moteur",raw*0.1 [°C]',
  'DA,18DA,0101,1,OK,"Régime ""moteur""",raw*10 [tr/min]',
  'BB,18DB,0200,2,OK,Pression,raw [kPa]',
  'BB,18DB,0201,2,KO,Inconnu,',
].join('\r\n');

describe('générateur de fichiers d’input', () => {
  it('parse un CSV primaire en conservant séparateur, CRLF et BOM', () => {
    const table = parseInputTable('\uFEFF' + SAMPLE, 'pids-29bit.csv');
    expect(table.delimiter).toBe(',');
    expect(table.eol).toBe('\r\n');
    expect(table.hasBom).toBe(true);
    expect(table.header).toEqual([
      'ecu',
      'request_id',
      'did',
      'length_bytes',
      'status',
      'meaning_fr',
      'decoding_fr',
    ]);
    expect(table.rows).toHaveLength(4);
    expect(table.rows[0][5]).toBe('Température, moteur');
    expect(table.rows[1][5]).toBe('Régime "moteur"');
  });

  it('filtre les lignes uniquement sur les colonnes autorisées', () => {
    const table = parseInputTable(SAMPLE, 'pids-29bit.csv');
    expect(inputColumnValues(table, 0)).toEqual(['BB', 'DA']);
    const filtered = filterInputRows(table, new Map([[0, new Set(['BB'])]]));
    expect(filtered).toHaveLength(2);
    expect(filtered.every((row) => row[0] === 'BB')).toBe(true);
    const combined = filterInputRows(
      table,
      new Map([
        [0, new Set(['DA'])],
        [4, new Set(['OK'])],
      ]),
    );
    expect(combined).toHaveLength(2);
    expect(filterInputRows(table, new Map())).toHaveLength(4);
  });

  it('réexporte les lignes filtrées dans le même format (en-tête, délimiteur, guillemets, CRLF, BOM)', () => {
    const table = parseInputTable('\uFEFF' + SAMPLE, 'pids-29bit.csv');
    const filtered = filterInputRows(table, new Map([[0, new Set(['DA'])]]));
    const output = serializeInputTable(table, filtered);
    expect(output.startsWith('\uFEFF')).toBe(true);
    expect(output).toContain('\r\n');
    expect(output.split('\r\n')[0]).toBe(
      '\uFEFFecu,request_id,did,length_bytes,status,meaning_fr,decoding_fr',
    );
    expect(output).toContain('"Température, moteur"');
    expect(output).toContain('"Régime ""moteur"""');
    expect(output).not.toContain('BB,');
    // Un ré-import du fichier secondaire redonne exactement les lignes filtrées.
    const roundTrip = parseInputTable(output, 'pids-29bit_filtre.csv');
    expect(roundTrip.header).toEqual(table.header);
    expect(roundTrip.rows).toEqual(filtered);
  });

  it('détecte le point-virgule et nomme le fichier secondaire', () => {
    const table = parseInputTable('a;b\n1;2\n', 'source.csv');
    expect(table.delimiter).toBe(';');
    expect(serializeInputTable(table, filterInputRows(table, new Map()))).toBe(
      'a;b\n1;2\n',
    );
    expect(inputSecondaryFileName('pids-29bit.csv')).toBe('pids-29bit_filtre.csv');
  });

  it('refuse un fichier vide', () => {
    expect(() => parseInputTable('   ', 'vide.csv')).toThrow(/vide/);
  });
});

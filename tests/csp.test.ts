import { describe, expect, it } from 'vitest';
import {
  buildCspLibraryFormulas,
  buildCspLibraryUnits,
  convertCspFormula,
  cspUnitLabel,
  parseCspFile,
} from '../src/lib/csp';
import { evaluateFormula } from '../src/lib/formula';

describe('convertCspFormula', () => {
  it('convertit les octets, les opérations et les parenthèses', () => {
    expect(convertCspFormula('(A*256+B)/100')).toEqual({
      formula: '(byte(0)*256+byte(1))/100',
      error: null,
    });
    expect(convertCspFormula('AC*16777216+AD')).toEqual({
      formula: 'byte(28)*16777216+byte(29)',
      error: null,
    });
  });

  it('convertit SIGNED, FLOAT32 et les opérateurs bit à bit @&', () => {
    expect(convertCspFormula('(SIGNED(E)*256+F)/10')).toEqual({
      formula: '(signed8(byte(4))*256+byte(5))/10',
      error: null,
    });
    expect(convertCspFormula('FLOAT32(A,B,C,D)')).toEqual({
      formula: 'float32(byte(0),byte(1),byte(2),byte(3))',
      error: null,
    });
    expect(convertCspFormula('((A@&15)-6)*5')).toEqual({
      formula: '((byte(0)&15)-6)*5',
      error: null,
    });
  });

  it('refuse les références croisées et les formules invalides', () => {
    const reference = convertCspFormula('({CEL Tension [DB 9007]}-A)*1000');
    expect(reference.formula).toBeNull();
    expect(reference.error).toContain('Référence croisée');

    const empty = convertCspFormula('   ');
    expect(empty.formula).toBeNull();
    expect(empty.error).toContain('vide');

    const unknownFunction = convertCspFormula('ShortSigned(A,B)');
    expect(unknownFunction.formula).toBeNull();
    expect(unknownFunction.error).not.toBeNull();
  });

  it('produit une formule évaluable avec dataHex', () => {
    const conversion = convertCspFormula('B*0.4');
    expect(conversion.formula).toBe('byte(1)*0.4');
    const result = evaluateFormula(conversion.formula ?? '', {
      raw: 0x01fafa,
      hex: 0x01fafa,
      dataHex: '01 FA FA',
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toBeCloseTo(100, 6);
  });
});

describe('cspUnitLabel', () => {
  it('retourne les unités lisibles des codes UN connus', () => {
    expect(cspUnitLabel(1)).toBe('km/h');
    expect(cspUnitLabel(3)).toBe('km');
    expect(cspUnitLabel(6)).toBe('tr/min');
    expect(cspUnitLabel(10)).toBe('V');
    expect(cspUnitLabel(14)).toBe('%');
    expect(cspUnitLabel(15)).toBe('°C');
    expect(cspUnitLabel(17)).toBe('s');
    expect(cspUnitLabel(18)).toBe('min');
    expect(cspUnitLabel(46)).toBe('kW');
    expect(cspUnitLabel(53)).toBe('W');
    expect(cspUnitLabel(54)).toBe('h');
    expect(cspUnitLabel(57)).toBe('min');
    expect(cspUnitLabel(59)).toBe('A');
    expect(cspUnitLabel(60)).toBe('kWh');
    expect(cspUnitLabel(69)).toBe('hPa');
  });

  it('laisse vide les codes génériques ou inconnus', () => {
    expect(cspUnitLabel(0)).toBe('');
    expect(cspUnitLabel(999)).toBe('');
    expect(cspUnitLabel(null)).toBe('');
  });
});

describe('parseCspFile', () => {
  const sample = JSON.stringify([
    {
      CMD: '22F4BE',
      HDR: 'DADAF1',
      FR: 'B*0.4',
      UN: 0,
      NM: 'BAT Santé du système [DA F4BE]',
      SNM: 'F4BE',
    },
    {
      CMD: '22F49A',
      HDR: 'DADAF1',
      FR: '(SIGNED(E)*256+F)/10',
      UN: 59,
      NM: 'BAT Courant [DA F49A]',
      SNM: 'Courant',
    },
    {
      CMD: '2201B9',
      HDR: 'DA2DF1',
      FR: 'A',
      UN: 0,
      NM: 'Sans crochets dans le nom',
      SNM: '01B9',
    },
    {
      CMD: '225678',
      HDR: 'DADDF1',
      FR: '{Référence croisée}',
      UN: 0,
      NM: 'Entrée non convertible [DD 5678]',
      SNM: '5678',
    },
  ]);

  it('lit le BOM UTF-8 et extrait ECU/DID depuis NM puis HDR/CMD', () => {
    const entries = parseCspFile(`\uFEFF${sample}`);
    expect(entries).toHaveLength(4);
    expect(entries[0]).toMatchObject({
      key: 'DA-F4BE',
      ecu: 'DA',
      did: 'F4BE',
      baseFormula: 'B*0.4',
      convertedFormula: 'byte(1)*0.4',
      conversionError: null,
      exportable: true,
      unitCode: 0,
    });
    expect(entries[2]).toMatchObject({
      key: '2D-01B9',
      name: 'Sans crochets dans le nom',
      convertedFormula: 'byte(0)',
      exportable: true,
    });
    expect(entries[3]).toMatchObject({
      key: 'DD-5678',
      exportable: false,
      convertedFormula: null,
    });
    expect(entries[3].conversionError).toContain('Référence croisée');
  });

  it('rejette les fichiers invalides', () => {
    expect(() => parseCspFile('pas du json')).toThrow(/JSON invalide/);
    expect(() => parseCspFile('{"a":1}')).toThrow(/tableau JSON/);
    expect(() => parseCspFile('[]')).toThrow(/aucune entrée/);
  });

  it('gère les doublons ECU-DID en retenant la dernière ligne cochée', () => {
    const entries = parseCspFile(
      JSON.stringify([
        { CMD: '22F49A', FR: 'A', NM: 'Premier [DA F49A]' },
        { CMD: '22F49A', FR: 'B', NM: 'Second [DA F49A]' },
        { CMD: '22F4BE', FR: 'C', NM: 'Santé [DA F4BE]' },
      ]),
    );
    const formulas = buildCspLibraryFormulas(entries, new Set([0, 1, 2]));
    expect(formulas).toEqual({
      'DA-F49A': 'byte(1)',
      'DA-F4BE': 'byte(2)',
    });
    expect(buildCspLibraryFormulas(entries, new Set([1]))).toEqual({
      'DA-F49A': 'byte(1)',
    });
  });

  it('conserve les formules existantes sauf choix explicite de remplacement', () => {
    const entries = parseCspFile(
      JSON.stringify([
        { CMD: '22F49A', FR: 'A', NM: 'Premier [DA F49A]' },
        { CMD: '22F49A', FR: 'B', NM: 'Second [DA F49A]' },
        { CMD: '22F4BE', FR: 'C', NM: 'Santé [DA F4BE]' },
      ]),
    );
    const choices = new Map<number, 'keep' | 'replace'>([
      [0, 'keep'],
      [1, 'replace'],
      [2, 'keep'],
    ]);
    expect(buildCspLibraryFormulas(entries, new Set([0, 1, 2]), choices)).toEqual({
      'DA-F49A': 'byte(1)',
    });
    expect(buildCspLibraryFormulas(entries, new Set([0, 2]), choices)).toEqual({});
    expect(buildCspLibraryFormulas(entries, new Set([0, 2]), new Map())).toEqual({
      'DA-F49A': 'byte(0)',
      'DA-F4BE': 'byte(2)',
    });
  });

  it('exporte uniquement les unités renseignées des lignes cochées', () => {
    const entries = parseCspFile(sample);
    const units = new Map<number, string>([
      [0, ' % '],
      [1, ''],
      [2, '   '],
      [3, 'kW'],
    ]);
    expect(buildCspLibraryUnits(entries, new Set([0, 1, 2]), units)).toEqual({
      'DA-F4BE': '%',
    });
    expect(buildCspLibraryUnits(entries, new Set([0, 1, 2, 3]), units)).toEqual({
      'DA-F4BE': '%',
    });
  });
});

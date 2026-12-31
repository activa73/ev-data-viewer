import { describe, expect, it } from 'vitest';
import { convertPidsDecoding, parsePidsCsvFile } from '../src/lib/pidsCsv';
import { evaluateFormula } from '../src/lib/formula';

const header =
  'ecu,request_id,did,length_bytes,status,confidence,evidence,meaning_en,meaning_fr,decoding_en,decoding_fr,example,notes_en,notes_fr';

function csv(...lines: string[]): string {
  return [header, ...lines].join('\n');
}

describe('convertPidsDecoding', () => {
  it('convertit les formules raw simples et extrait l’unité', () => {
    expect(convertPidsDecoding('(raw - 300) x 0,01 [%]')).toEqual({
      formula: '(raw - 300)*0.01',
      error: null,
      unit: '%',
    });
    expect(convertPidsDecoding('raw/1024 [V] ?')).toEqual({
      formula: 'raw/1024',
      error: null,
      unit: 'V',
    });
    expect(convertPidsDecoding('raw [bits 7-7]')).toEqual({
      formula: 'raw',
      error: null,
      unit: null,
    });
    expect(convertPidsDecoding('raw x 2 [bits 4-15] [d]')).toEqual({
      formula: 'raw*2',
      error: null,
      unit: 'd',
    });
    expect(convertPidsDecoding('raw x 0,01 [kW], positif en charge')).toEqual({
      formula: 'raw*0.01',
      error: null,
      unit: 'kW',
    });
  });

  it('convertit les entiers signés int8/int16/int32', () => {
    expect(convertPidsDecoding('int16 x 0,000976563 [V], signé')).toEqual({
      formula: 'signed16(raw)*0.000976563',
      error: null,
      unit: 'V',
    });
    expect(convertPidsDecoding('-(int32)/1000 [A], positif en décharge')).toEqual({
      formula: '-(signed32(raw))/1000',
      error: null,
      unit: 'A',
    });
    expect(convertPidsDecoding('int8/10 [m/s2], positive en ralentissant')).toEqual({
      formula: 'signed8(raw)/10',
      error: null,
      unit: 'm/s²',
    });
  });

  it('marque les décodages absents ou textuels comme non convertibles', () => {
    expect(convertPidsDecoding('')).toEqual({
      formula: null,
      error: 'Décodage absent du fichier CSV.',
      unit: null,
    });
    const textual = convertPidsDecoding('0 normale, 1 éco, 2 sport');
    expect(textual.formula).toBeNull();
    expect(textual.error).toContain('non convertible');
  });

  it('produit une formule évaluable', () => {
    const conversion = convertPidsDecoding('(raw - 300) x 0,01 [%]');
    expect(conversion.formula).not.toBeNull();
    const result = evaluateFormula(conversion.formula ?? '', {
      raw: 0x14b4,
      hex: 0x14b4,
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toBeCloseTo(50, 6);
  });
});

describe('parsePidsCsvFile', () => {
  it('produit des entrées au format du tableau .csp', () => {
    const text = `\uFEFF${csv(
      'DB,18DADBF1,9001,2,identified,5,measured,Real SOC,Charge réelle,"(raw - 300) x 0.01 [%]","(raw - 300) x 0,01 [%]",0x14B4 -> 50 %,notes,notes',
      'DA,18DADAF1,0129,2,identified,5,measured,12V,12 V ,raw/100 [V],raw/100 [V],0x0546 -> 13.5 V,notes,notes',
      'DA,18DADAF1,0106,1,identified,4,source,Off,Contact coupé,0 mis 1 coupé,7 coupé 0 mis,,notes,notes',
      'DC,18DADCF1,9015,4,unknown,,,,,,,,never followed,never suivi',
    )}`;
    const entries = parsePidsCsvFile(text);
    expect(entries).toHaveLength(3);
    expect(entries[0]).toMatchObject({
      key: 'DB-9001',
      ecu: 'DB',
      did: '9001',
      name: 'Charge réelle',
      command: '229001',
      header: '18DADBF1',
      baseFormula: '(raw - 300) x 0,01 [%]',
      convertedFormula: '(raw - 300)*0.01',
      conversionError: null,
      exportable: true,
      unitCode: null,
      suggestedUnit: '%',
    });
    expect(entries[1]).toMatchObject({
      key: 'DA-0129',
      name: '12 V',
      convertedFormula: 'raw/100',
      suggestedUnit: 'V',
      exportable: true,
    });
    expect(entries[2]).toMatchObject({
      key: 'DA-0106',
      convertedFormula: null,
      exportable: false,
    });
    expect(entries[2].conversionError).toContain('non convertible');
  });

  it('rejette les CSV sans colonnes attendues', () => {
    expect(() => parsePidsCsvFile('')).toThrow(/vide/);
    expect(() => parsePidsCsvFile('a,b\n1,2')).toThrow(/ecu et did/);
    expect(() => parsePidsCsvFile('ecu,did\nDA,0129')).toThrow(/meaning_fr/);
  });
});

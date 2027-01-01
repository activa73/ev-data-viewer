import { describe, expect, it } from 'vitest';
import { buildInterpretation } from '../src/lib/interpretation';
import {
  AI_SECTION_MARKER,
  buildAiInterpretationMessages,
  mergeAiInterpretation,
} from '../src/lib/interpretationAi';
import type { SeriesData, SeriesRow } from '../src/lib/types';

function row(index: number, timestampMs: number, rawValue: string): SeriesRow {
  return {
    index,
    timestampMs,
    ecu: '0xDA',
    ecuName: 'EVC-HCM-VCM',
    did: '02D2',
    parameterKey: '0xDA/02D2',
    parameterName: 'Feux de détresse allumés',
    rawValue,
    rawFrame: `62 02 D2 0${rawValue}`,
    dataHex: `0${rawValue}`,
    nrc: '',
    durationMs: null,
    sentFrame: '22 02D2',
    message: '',
    value: Number(rawValue),
  };
}

const SERIES: SeriesData = {
  kind: 'series',
  fileName: 'test.csv',
  rows: [row(0, 0, '0'), row(1, 1000, '1'), row(2, 2000, '0')],
  parameters: [
    {
      key: '0xDA/02D2',
      ecu: '0xDA',
      did: '02D2',
      name: 'Feux de détresse allumés',
      points: [],
      min: 0,
      max: 1,
      hasNumeric: true,
      meanIntervalMs: 1000,
      medianIntervalMs: 1000,
    },
  ],
  startMs: 0,
  endMs: 3000,
  durationMs: 3000,
  warnings: [],
  ignoredRows: 0,
  outOfOrder: false,
};

describe('analyse IA locale — prompt et fusion', () => {
  it('construit des messages structurés avec les faits de l’interprétation', () => {
    const segments = [{ startSec: 0.5, endSec: null, text: 'je mets les warning à ON' }];
    const result = buildInterpretation(SERIES, segments);
    const messages = buildAiInterpretationMessages(SERIES, segments, result, {
      vehicle: {
        year: '2026',
        model: 'Renault 5 E-Tech',
        trim: 'Techno',
        version: '26b',
        battery: '52 kWh',
        country: 'France',
        dongle: 'Vgate vLinker MC',
        ecuFileName: '',
        ecuFileContent: '',
      },
    });
    expect(messages).toHaveLength(2);
    expect(messages[0].role).toBe('system');
    expect(messages[0].content).toContain('ingénieur diagnostic automobile');
    expect(messages[1].content).toContain('FAITS STRUCTURÉS DE LA CAPTURE OBD');
    expect(messages[1].content).toContain('test.csv');
    expect(messages[1].content).toContain('0xDA/02D2');
    expect(messages[1].content).toContain('je mets les warning à ON');
    expect(messages[1].content).toContain('ASSOCIATIONS');
    expect(messages[1].content).toContain('SYNTHÈSE DÉTERMINISTE DE RÉFÉRENCE');
  });

  it('insère et remplace la section IA sans casser le rapport déterministe', () => {
    const result = buildInterpretation(SERIES, []);
    const merged = mergeAiInterpretation(result.text, 'Analyse IA de test.');
    expect(merged).toContain(AI_SECTION_MARKER);
    expect(merged).toContain('Analyse IA de test.');
    expect(merged).toContain('Véhicule');
    const replaced = mergeAiInterpretation(merged, 'Nouvelle analyse IA.');
    expect(replaced).not.toContain('Analyse IA de test.');
    expect(replaced).toContain('Nouvelle analyse IA.');
    expect(replaced.split(AI_SECTION_MARKER)).toHaveLength(2);
  });
});

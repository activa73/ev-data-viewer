import { describe, expect, it } from 'vitest';
import { buildInterpretation, isInterpretationReport } from '../src/lib/interpretation';
import type { SeriesData, SeriesRow } from '../src/lib/types';

function makeRow(index: number, timestampMs: number, rawValue: string): SeriesRow {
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
  rows: [
    makeRow(0, 0, '0'),
    makeRow(1, 8360, '1'),
    makeRow(2, 12190, '0'),
    makeRow(3, 15981, '1'),
    makeRow(4, 19170, '0'),
  ],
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
      meanIntervalMs: 200,
      medianIntervalMs: 200,
    },
  ],
  startMs: 0,
  endMs: 21585,
  durationMs: 21585,
  warnings: [],
  ignoredRows: 0,
  outOfOrder: false,
};

const SEGMENTS = [
  { startSec: 6.14, endSec: null, text: 'Je vais mettre les warning à ON' },
  { startSec: 11.1, endSec: null, text: 'je les repasse OFF, je les repasse ON, je les repasse OFF' },
];

describe('isInterpretationReport', () => {
  it('reconnaît le nom de fichier et le début du contenu', () => {
    expect(isInterpretationReport('test_Interpretation.txt', '')).toBe(true);
    expect(
      isInterpretationReport('rapport.txt', '\uFEFFInterprétation du test — test.csv\n'),
    ).toBe(true);
    expect(isInterpretationReport('test_Transcription.txt', '00:00.000 — Bonjour')).toBe(false);
  });
});

describe('buildInterpretation', () => {
  it('relie les annonces ON/OFF aux transitions du DID', () => {
    const result = buildInterpretation(SERIES, SEGMENTS);
    expect(result.transitions).toHaveLength(4);
    expect(result.actions).toHaveLength(4);
    expect(result.matches).toHaveLength(4);
    expect(result.text).toContain('Les 4 annonce(s)');
    expect(result.text).toContain('Tous les changements observés sont cohérents');
    expect(result.text).toContain('00:08.360');
    expect(result.text).toContain('0 → 1');
  });

  it('produit une analyse données seules sans transcript', () => {
    const result = buildInterpretation(SERIES, []);
    expect(result.matches).toHaveLength(0);
    expect(result.text).toContain('Aucun transcript disponible');
    expect(result.text).toContain("4 changement(s) d'état");
  });

  it("ajoute les informations véhicule et le calculateur concerné à l'en-tête", () => {
    const result = buildInterpretation(SERIES, SEGMENTS, {
      vehicle: {
        year: '2025',
        model: 'Renault 5 E-Tech',
        trim: 'Techno',
        battery: '52 kWh',
        country: 'France',
        dongle: 'Vgate vLinker MC',
        ecuFileName: 'Calculateurs disponibles.txt',
        ecuFileContent: '',
      },
      ecus: [
        {
          name: 'CM -PowertrainCtrl',
          address: 'DA',
          bus: '29 bit',
          supplier: '',
          softwareVersion: '37D32290R',
          partNumber: 'CFB94A54',
        },
      ],
    });
    expect(result.text).toContain('Véhicule');
    expect(result.text).toContain('- Modèle : Renault 5 E-Tech');
    expect(result.text).toContain('- Finition : Techno');
    expect(result.text).toContain('- Année : 2025');
    expect(result.text).toContain('- Batterie : 52 kWh');
    expect(result.text).toContain('- Pays : France');
    expect(result.text).toContain('Calculateurs concernés');
    expect(result.text).toContain(
      '- ECU DA — CM -PowertrainCtrl (29 bit · version logicielle 37D32290R · réf. pièce / étalonnage CFB94A54)',
    );
  });

  it('utilise les valeurs calculées et les unités quand une formule est définie', () => {
    const result = buildInterpretation(SERIES, SEGMENTS, {
      formulas: { '0xDA/02D2': 'raw * 10' },
      units: { '0xDA/02D2': '%' },
    });
    expect(result.text).toContain('Valeurs calculées utilisées : 1 paramètre(s) avec formule');
    expect(result.text).toContain('calculé (raw * 10, unité %)');
    expect(result.text).toContain('0 % → 10 %');
    expect(result.matches).toHaveLength(4);
    expect(result.text).toContain('Valeurs moyennes (paramètres analogiques)');
    expect(result.text).toContain('4 % en moyenne (min 0 %, max 10 %, 5 mesures)');
  });

  it('affiche la moyenne des paramètres analogiques mais pas des booléens 0/1', () => {
    const binary = buildInterpretation(SERIES, []);
    expect(binary.text).not.toContain('Valeurs moyennes (paramètres analogiques)');

    const analogSeries: SeriesData = {
      ...SERIES,
      rows: [
        makeRow(0, 0, '0'),
        makeRow(1, 1000, '10'),
        makeRow(2, 2000, '20'),
        makeRow(3, 3000, '30'),
      ],
      parameters: [
        {
          ...SERIES.parameters[0],
          name: 'Température batterie',
          min: 0,
          max: 30,
        },
      ],
    };
    const analog = buildInterpretation(analogSeries, [], {
      units: { '0xDA/02D2': '°C' },
    });
    expect(analog.text).toContain('Valeurs moyennes (paramètres analogiques)');
    expect(analog.text).toContain('15 °C en moyenne');
    expect(analog.text).toContain('min 0 °C, max 30 °C, 4 mesures');
  });

  it('affiche la moyenne des paramètres analogiques même si la valeur est constante', () => {
    const constantAnalog: SeriesData = {
      ...SERIES,
      rows: [
        makeRow(0, 0, '1066'),
        makeRow(1, 1000, '1066'),
        makeRow(2, 2000, '1066'),
      ],
      parameters: [
        {
          ...SERIES.parameters[0],
          name: 'Tension réseau 12 V (V)',
          min: 1066,
          max: 1066,
        },
      ],
    };
    const result = buildInterpretation(constantAnalog, [], {
      units: { '0xDA/02D2': 'V' },
    });
    expect(result.text).toContain('Valeurs moyennes (paramètres analogiques)');
    expect(result.text).toContain('1066 V en moyenne');
    expect(result.text).toContain('min 1066 V, max 1066 V, 3 mesures');
  });
});

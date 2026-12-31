import { describe, expect, it } from 'vitest';
import { parseGpx } from '../src/lib/gpx';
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
        version: '26',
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
    expect(result.text).toContain('Paramètre');
    expect(result.text).toContain('Nb mesures');
    expect(result.text).toMatch(
      /0xDA\/02D2\s+Feux de détresse allumés\s+4 %\s+0 %\s+10 %\s+5\b/,
    );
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
    expect(analog.text).toMatch(
      /0xDA\/02D2\s+Feux de détresse allumés\s+15 °C\s+0 °C\s+30 °C\s+4\b/,
    );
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
    expect(result.text).toMatch(
      /0xDA\/02D2\s+Feux de détresse allumés\s+1066 V\s+1066 V\s+1066 V\s+3\b/,
    );
  });

  it('aligne les colonnes du tableau des paramètres analogiques', () => {
    const makeAnalogRow = (
      index: number,
      timestampMs: number,
      rawValue: string,
      did: string,
      parameterName: string,
    ): SeriesRow => ({
      ...makeRow(index, timestampMs, rawValue),
      did,
      parameterKey: `0xDA/${did}`,
      parameterName,
    });
    const analogSeries: SeriesData = {
      ...SERIES,
      rows: [
        makeAnalogRow(0, 0, '10', '0129', 'Température batterie'),
        makeAnalogRow(1, 0, '100', '012A', 'Tension réseau 12 V (V)'),
        makeAnalogRow(2, 1000, '20', '0129', 'Température batterie'),
        makeAnalogRow(3, 1000, '120', '012A', 'Tension réseau 12 V (V)'),
        makeAnalogRow(4, 2000, '30', '0129', 'Température batterie'),
        makeAnalogRow(5, 2000, '125', '012A', 'Tension réseau 12 V (V)'),
      ],
    };
    const result = buildInterpretation(analogSeries, [], {
      units: { '0xDA/0129': '°C', '0xDA/012A': 'V' },
    });
    const lines = result.text.split('\n');
    const headerIndex = lines.findIndex((line) => line.startsWith('Paramètre'));
    expect(headerIndex).toBeGreaterThanOrEqual(0);
    const header = lines[headerIndex];
    expect(lines[headerIndex + 1]).toMatch(/^-+\s+-+\s+-+\s+-+\s+-+\s+-+$/);
    const row1 = lines[headerIndex + 2];
    const row2 = lines[headerIndex + 3];
    expect(row1.startsWith('0xDA/0129')).toBe(true);
    expect(row2.startsWith('0xDA/012A')).toBe(true);
    expect(header.indexOf('Nom DID')).toBeGreaterThan(header.indexOf('Paramètre'));
    const columns = ['Moyenne', 'Min', 'Max', 'Nb mesures'].map((title) =>
      header.indexOf(title),
    );
    for (const position of columns) expect(position).toBeGreaterThan(0);
    const cell = (line: string, index: number): string =>
      line
        .slice(columns[index], index < columns.length - 1 ? columns[index + 1] : undefined)
        .trim();
    expect(cell(row1, 0)).toBe('20 °C');
    expect(cell(row1, 1)).toBe('10 °C');
    expect(cell(row1, 2)).toBe('30 °C');
    expect(cell(row1, 3)).toBe('3');
    expect(cell(row2, 0)).toBe('115 V');
    expect(cell(row2, 1)).toBe('100 V');
    expect(cell(row2, 2)).toBe('125 V');
    expect(cell(row2, 3)).toBe('3');
  });

  it('affiche tous les paramètres et toutes les moyennes analogiques sans troncature', () => {
    const count = 15;
    const rows: SeriesRow[] = [];
    const parameters: SeriesData['parameters'] = [];
    const units: Record<string, string> = {};
    for (let i = 0; i < count; i++) {
      const did = (0x0100 + i).toString(16).toUpperCase().padStart(4, '0');
      const key = `0xDA/${did}`;
      const name = `Paramètre ${i + 1}`;
      rows.push(
        { ...makeRow(i * 2, 0, '10'), did, parameterKey: key, parameterName: name },
        {
          ...makeRow(i * 2 + 1, 1000, '20'),
          did,
          parameterKey: key,
          parameterName: name,
        },
      );
      parameters.push({
        key,
        ecu: '0xDA',
        did,
        name,
        points: [],
        min: 10,
        max: 20,
        hasNumeric: true,
        meanIntervalMs: 1000,
        medianIntervalMs: 1000,
      });
      units[key] = 'V';
    }
    const result = buildInterpretation({ ...SERIES, rows, parameters }, [], { units });
    expect(result.analogSummaries).toHaveLength(count);
    expect(result.text).toContain('  · 0xDA/010E Paramètre 15');
    expect(result.text).toMatch(/0xDA\/010E\s+Paramètre 15\s+15 V\s+10 V\s+20 V\s+2\b/);
    expect(result.text).not.toContain('autre(s)');
  });

  it('affiche tous les changements et toutes les annonces sans troncature', () => {
    const transitionsCount = 46;
    const rows: SeriesRow[] = [];
    for (let i = 0; i <= transitionsCount; i++) {
      rows.push(makeRow(i, i * 1000, i % 2 === 0 ? '0' : '1'));
    }
    const segments = [];
    for (let i = 1; i <= 45; i++) {
      segments.push({ startSec: i, endSec: null, text: i % 2 === 1 ? 'ON' : 'OFF' });
    }
    const result = buildInterpretation({ ...SERIES, rows }, segments);
    expect(result.transitions).toHaveLength(transitionsCount);
    expect(result.actions).toHaveLength(45);
    expect(result.text).toContain('- 00:46.000 —');
    expect(result.text).toContain('- 00:45.000 — ON (« ON »)');
    expect(result.text).not.toContain('autre(s)');
  });

  it('intègre le trajet GPS et les positions aux annonces du transcript', () => {
    const gpx = parseGpx(
      `<?xml version="1.0"?><gpx version="1.1"><trk><trkseg>
        <trkpt lat="45.00000" lon="6.00000"><ele>250</ele><time>1970-01-01T00:00:00Z</time></trkpt>
        <trkpt lat="45.00050" lon="6.00050"><ele>260</ele><time>1970-01-01T00:00:10Z</time></trkpt>
        <trkpt lat="45.00100" lon="6.00100"><ele>255</ele><time>1970-01-01T00:00:25Z</time></trkpt>
      </trkseg></trk></gpx>`,
      'test.gpx',
    );
    const result = buildInterpretation(SERIES, SEGMENTS, {
      gps: { fileName: 'test.gpx', track: gpx },
    });
    expect(result.text).toContain('Trajet GPS');
    expect(result.text).toContain(
      '- Fichier : test.gpx — 3 point(s) dont 3 horodaté(s)',
    );
    expect(result.text).toContain('- Distance :');
    expect(result.text).toContain('- Vitesse : moyenne');
    expect(result.text).toContain('- Altitude : min 250 m · max 260 m');
    expect(result.text).toContain(
      '- Synchronisation : décalage GPX 0,00 s par rapport à la capture',
    );
    expect(result.text).toContain('- Départ : 45.00000, 6.00000 (250 m)');
    expect(result.text).toMatch(/GPS 45\.\d{5}, 6\.\d{5}.* du départ/);
    expect(result.text).toContain('positions GPS interpolées');

    const shifted = buildInterpretation(SERIES, SEGMENTS, {
      gps: { fileName: 'test.gpx', track: gpx, offsetSec: -20 },
    });
    expect(shifted.text).toContain('décalage GPX -20,00 s');
    expect(shifted.text).not.toContain('GPS 45.');
  });

  it('signale l’absence de GPS ou d’horodatage', () => {
    const withoutGps = buildInterpretation(SERIES, SEGMENTS);
    expect(withoutGps.text).toContain('- Aucun fichier GPX chargé');
    expect(withoutGps.text).toContain('aucune donnée GPS fournie');

    const untimed = parseGpx(
      '<gpx><trk><trkseg><trkpt lat="45" lon="6"/><trkpt lat="45.001" lon="6.001"/></trkseg></trk></gpx>',
      'untimed.gpx',
    );
    const result = buildInterpretation(SERIES, SEGMENTS, {
      gps: { fileName: 'untimed.gpx', track: untimed },
    });
    expect(result.text).toContain('horodatages absents');
    expect(result.text).toContain('corrélation temporelle du trajet');
  });
});

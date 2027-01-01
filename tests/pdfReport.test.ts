import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { parseGpx } from '../src/lib/gpx';
import { buildInterpretation } from '../src/lib/interpretation';
import { buildPdfReport } from '../src/lib/pdfReport';
import type { SeriesData, SeriesRow } from '../src/lib/types';

function makeRow(index: number, timestampMs: number, rawValue: string): SeriesRow {
  return {
    index,
    timestampMs,
    ecu: '0xDA',
    ecuName: 'EVC-HCM-VCM',
    did: '0129',
    parameterKey: '0xDA/0129',
    parameterName: 'Tension réseau 12 V (V)',
    rawValue,
    rawFrame: `62 01 29 ${rawValue}`,
    dataHex: rawValue,
    nrc: '',
    durationMs: null,
    sentFrame: '22 0129',
    message: '',
    value: Number(rawValue),
  };
}

const SERIES: SeriesData = {
  kind: 'series',
  fileName: '20261230-145301_OBDCaptureSeries.csv',
  rows: [makeRow(0, 0, '1200'), makeRow(1, 1000, '1250'), makeRow(2, 2000, '1300')],
  parameters: [
    {
      key: '0xDA/0129',
      ecu: '0xDA',
      did: '0129',
      name: 'Tension réseau 12 V (V)',
      points: [],
      min: 1200,
      max: 1300,
      hasNumeric: true,
      meanIntervalMs: 1000,
      medianIntervalMs: 1000,
    },
  ],
  startMs: 0,
  endMs: 2000,
  durationMs: 2000,
  warnings: [],
  ignoredRows: 0,
  outOfOrder: false,
};

const VEHICLE = {
  year: '2026',
  model: 'Renault 5 E-Tech',
  trim: 'Iconiq',
  version: '26b',
  battery: '52 kWh',
  country: 'France',
  dongle: 'Vgate vLinker MD',
  ecuFileName: 'Calculateurs.txt',
  ecuFileContent: '',
};

const ECUS = [
  {
    name: 'CM -PowertrainCtrl',
    address: 'DA',
    bus: '29 bit',
    supplier: '',
    softwareVersion: '37D32290R',
    partNumber: 'CFB94A54',
  },
];

function multiParameterSeries(): SeriesData {
  const make = (
    index: number,
    timestampMs: number,
    parameterKey: string,
    did: string,
    parameterName: string,
    rawValue: string,
  ): SeriesRow => ({
    index,
    timestampMs,
    ecu: '0xDA',
    ecuName: 'EVC-HCM-VCM',
    did,
    parameterKey,
    parameterName,
    rawValue,
    rawFrame: `62 ${did} ${rawValue}`,
    dataHex: rawValue,
    nrc: '',
    durationMs: null,
    sentFrame: `22 ${did}`,
    message: '',
    value: Number(rawValue),
  });
  const rows = [
    make(0, 0, '0xDA/0129', '0129', 'Tension', '120'),
    make(1, 0, '0xDA/012A', '012A', 'Courant', '100'),
    make(2, 1000, '0xDA/0129', '0129', 'Tension', '125'),
    make(3, 1000, '0xDA/012A', '012A', 'Courant', '150'),
    make(4, 2000, '0xDA/0129', '0129', 'Tension', '130'),
    make(5, 2000, '0xDA/012A', '012A', 'Courant', '200'),
  ];
  return {
    kind: 'series',
    fileName: '20261230-150000_OBDCaptureSeries.csv',
    rows,
    parameters: [
      {
        key: '0xDA/0129',
        ecu: '0xDA',
        did: '0129',
        name: 'Tension',
        points: [],
        min: 120,
        max: 130,
        hasNumeric: true,
        meanIntervalMs: 1000,
        medianIntervalMs: 1000,
      },
      {
        key: '0xDA/012A',
        ecu: '0xDA',
        did: '012A',
        name: 'Courant',
        points: [],
        min: 100,
        max: 200,
        hasNumeric: true,
        meanIntervalMs: 1000,
        medianIntervalMs: 1000,
      },
    ],
    startMs: 0,
    endMs: 2000,
    durationMs: 2000,
    warnings: [],
    ignoredRows: 0,
    outOfOrder: false,
  };
}

describe('buildPdfReport', () => {
  it('génère un PDF multi-pages avec les annexes', async () => {
    const interpretation = buildInterpretation(SERIES, [], {
      vehicle: VEHICLE,
      ecus: ECUS,
      formulas: {},
      units: { '0xDA/0129': 'V' },
    });
    const bytes = await buildPdfReport({
      series: SERIES,
      interpretation,
      interpretationText: `${interpretation.text}\nNote éditée : température 20 °C -> OK.`,
      transcript: [{ time: '00:01.000', text: 'Test éteint, allumé.' }],
      vehicle: VEHICLE,
      ecus: ECUS,
      formulas: {},
      units: { '0xDA/0129': 'V' },
      rawKeys: new Set(['0xDA/0129']),
      calcKeys: new Set(),
      audio: {
        name: '20261230-145301.m4a',
        durationSec: 2,
        peaks: new Float32Array([0.1, 0.4, 0.8, 0.3, 0.2]),
      },
    });
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
    const loaded = await PDFDocument.load(bytes);
    // portrait (au moins 1) + graphique + onde audio
    expect(loaded.getPageCount()).toBeGreaterThanOrEqual(3);
  });

  it('ajoute un graphique par unité pour les courbes calculées', async () => {
    const series = multiParameterSeries();
    const formulas = { '0xDA/0129': 'raw * 0.01', '0xDA/012A': 'raw * 0.1' };
    const units = { '0xDA/0129': 'V', '0xDA/012A': 'A' };
    const interpretation = buildInterpretation(series, [], {
      vehicle: VEHICLE,
      ecus: ECUS,
      formulas,
      units,
    });
    const base = {
      series,
      interpretation,
      interpretationText: interpretation.text,
      transcript: [],
      vehicle: VEHICLE,
      ecus: ECUS,
      formulas,
      units,
      rawKeys: new Set(['0xDA/0129', '0xDA/012A']),
      audio: null,
    };
    const withoutCalc = await PDFDocument.load(
      await buildPdfReport({ ...base, calcKeys: new Set() }),
    );
    const oneUnit = await PDFDocument.load(
      await buildPdfReport({ ...base, calcKeys: new Set(['0xDA/0129']) }),
    );
    const twoUnits = await PDFDocument.load(
      await buildPdfReport({ ...base, calcKeys: new Set(['0xDA/0129', '0xDA/012A']) }),
    );
    // Un seul groupe d'unité ajoute déjà une page, deux unités en ajoutent deux.
    expect(oneUnit.getPageCount()).toBe(withoutCalc.getPageCount() + 1);
    expect(twoUnits.getPageCount()).toBe(withoutCalc.getPageCount() + 2);
  });

  it('ajoute l’annexe GPS uniquement quand l’option GPS est active', async () => {
    const track = parseGpx(
      `<gpx version="1.1"><trk><trkseg>
        <trkpt lat="48.85" lon="2.35"><time>2026-12-30T09:00:00Z</time></trkpt>
        <trkpt lat="48.86" lon="2.36"><time>2026-12-30T09:01:00Z</time></trkpt>
        <trkpt lat="48.87" lon="2.37"><time>2026-12-30T09:02:00Z</time></trkpt>
      </trkseg></trk></gpx>`,
      '20261229-175116_OBDCaptureSeries.gpx',
    );
    const interpretation = buildInterpretation(SERIES, [], {
      vehicle: VEHICLE,
      ecus: ECUS,
      formulas: {},
      units: { '0xDA/0129': 'V' },
    });
    const base = {
      series: SERIES,
      interpretation,
      interpretationText: interpretation.text,
      transcript: [],
      vehicle: VEHICLE,
      ecus: ECUS,
      formulas: {},
      units: { '0xDA/0129': 'V' },
      rawKeys: new Set(['0xDA/0129']),
      calcKeys: new Set<string>(),
      audio: null,
      gpx: { fileName: '20261229-175116_OBDCaptureSeries.gpx', track },
    };
    const withoutGps = await PDFDocument.load(
      await buildPdfReport({ ...base, sections: { gps: false, charts: false } }),
    );
    const withGps = await PDFDocument.load(
      await buildPdfReport({ ...base, sections: { gps: true, charts: false } }),
    );
    expect(withGps.getPageCount()).toBe(withoutGps.getPageCount() + 1);
    const png = Uint8Array.from(
      atob(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      ),
      (char) => char.charCodeAt(0),
    );
    const withMap = await PDFDocument.load(
      await buildPdfReport({
        ...base,
        sections: { gps: true, charts: false },
        gpx: { ...base.gpx, mapPng: png },
      }),
    );
    expect(withMap.getPageCount()).toBe(withoutGps.getPageCount() + 1);
  });

  it('respecte les options Mesures, Transcription, Interprétation et Graphiques', async () => {
    const count = 42;
    const rows: SeriesRow[] = [
      {
        index: 0,
        timestampMs: 0,
        ecu: '0xDA',
        ecuName: 'EVC-HCM-VCM',
        did: '0129',
        parameterKey: '0xDA/0129',
        parameterName: 'Paramètre 0',
        rawValue: '120',
        rawFrame: '62 01 29 120',
        dataHex: '120',
        nrc: '',
        durationMs: null,
        sentFrame: '22 0129',
        message: '',
        value: 120,
      },
    ];
    const parameters = Array.from({ length: count }, (_, i) => ({
      key: `0xDA/${(0x0100 + i).toString(16).toUpperCase()}`,
      ecu: '0xDA',
      did: (0x0100 + i).toString(16).toUpperCase(),
      name: `Paramètre ${i}`,
      points: [],
      min: 0,
      max: 1,
      hasNumeric: true,
      meanIntervalMs: null,
      medianIntervalMs: null,
    }));
    const series: SeriesData = { ...SERIES, rows, parameters };
    const interpretation = {
      text: 'Interprétation',
      transitions: [],
      actions: [],
      matches: [],
      analogSummaries: [],
      analogImpacts: [],
      analogCorrelations: [],
      simultaneousGroups: [],
      stateSummaries: [],
      latencies: [],
      gpsStops: [],
      coherenceChecks: [],
      tableRows: [],
      narrative: '',
      unexplainedTransitions: [],
      adaptiveWindowSec: 10,
      ignoredDebounces: 0,
      negatedActions: 0,
    };
    const transcript = Array.from({ length: 90 }, (_, i) => ({
      time: '00:01.000',
      text: `Séquence de transcription numéro ${i + 1} avec un texte suffisamment long pour occuper plusieurs lignes du rapport PDF.`,
    }));
    const longInterpretation = Array.from(
      { length: 120 },
      (_, i) => `Ligne d’interprétation numéro ${i + 1} avec un contenu détaillé.`,
    ).join('\n');
    const base = {
      series,
      interpretation,
      interpretationText: longInterpretation,
      transcript,
      vehicle: VEHICLE,
      ecus: ECUS,
      formulas: {},
      units: {},
      rawKeys: new Set<string>(),
      calcKeys: new Set<string>(),
      audio: { name: 'audio.m4a', durationSec: 2, peaks: null },
      gpx: null,
    };
    const full = await PDFDocument.load(await buildPdfReport(base));
    const fullPages = full.getPageCount();
    for (const option of ['charts', 'measures', 'transcript', 'interpretation'] as const) {
      const limited = await PDFDocument.load(
        await buildPdfReport({ ...base, sections: { [option]: false } }),
      );
      expect(limited.getPageCount()).toBeLessThan(fullPages);
    }
  });
});

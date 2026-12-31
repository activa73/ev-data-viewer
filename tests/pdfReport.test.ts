import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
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
});

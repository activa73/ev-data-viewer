import { describe, expect, it } from 'vitest';
import { parseGpx } from '../src/lib/gpx';
import { buildInterpretation, computeAdaptiveWindowSec } from '../src/lib/interpretation';
import {
  formatObjectDictionaryText,
  parseObjectDictionaryText,
} from '../src/lib/interpretationSettings';
import type { SeriesData, SeriesRow } from '../src/lib/types';

function row(
  index: number,
  timestampMs: number,
  rawValue: string,
  options: {
    did?: string;
    parameterName?: string;
    parameterKey?: string;
  } = {},
): SeriesRow {
  const did = options.did ?? '02D2';
  const parameterName = options.parameterName ?? 'Feux de détresse allumés';
  return {
    index,
    timestampMs,
    ecu: '0xDA',
    ecuName: 'EVC-HCM-VCM',
    did,
    parameterKey: options.parameterKey ?? `0xDA/${did}`,
    parameterName,
    rawValue,
    rawFrame: `62 ${did} 0${rawValue}`,
    dataHex: `0${rawValue}`,
    nrc: '',
    durationMs: null,
    sentFrame: `22 ${did}`,
    message: '',
    value: Number(rawValue),
  };
}

function parameter(
  key: string,
  did: string,
  name: string,
): SeriesData['parameters'][number] {
  return {
    key,
    ecu: '0xDA',
    did,
    name,
    points: [],
    min: 0,
    max: 1,
    hasNumeric: true,
    meanIntervalMs: 1000,
    medianIntervalMs: 1000,
  };
}

function makeSeries(
  rows: SeriesRow[],
  parameters: SeriesData['parameters'],
  durationMs = rows.length > 0 ? rows[rows.length - 1].timestampMs + 1000 : 1000,
): SeriesData {
  return {
    kind: 'series',
    fileName: 'corpus.csv',
    rows,
    parameters,
    startMs: 0,
    endMs: durationMs,
    durationMs,
    warnings: [],
    ignoredRows: 0,
    outOfOrder: false,
  };
}

const WARNING_SERIES = makeSeries(
  [
    row(0, 0, '0'),
    row(1, 1000, '1'),
    row(2, 3000, '0'),
  ],
  [parameter('0xDA/02D2', '02D2', 'Feux de détresse allumés')],
  4000,
);

describe('corpus de régression — négation, futur et scoring', () => {
  it('écarte les annonces négatives et repère le futur', () => {
    const result = buildInterpretation(WARNING_SERIES, [
      { startSec: 0.5, endSec: null, text: "Je n'allume pas les warning" },
      { startSec: 0.9, endSec: null, text: 'Je vais allumer les warning à ON' },
    ]);
    expect(result.negatedActions).toBe(1);
    expect(result.actions[0].negated).toBe(true);
    expect(result.actions[0].tense).toBe('present');
    expect(result.actions[1].negated).toBe(false);
    expect(result.actions[1].tense).toBe('future');
    expect(result.matches).toHaveLength(1);
    expect(result.matches[0].action.negated).toBe(false);
    expect(result.text).toContain('négation détectée');
    expect(result.text).toContain('annonce au futur');
    expect(result.text).toContain('annonce(s) négative(s) écartée(s)');
  });

  it('donne une confiance élevée quand l’objet correspond au paramètre', () => {
    const result = buildInterpretation(WARNING_SERIES, [
      { startSec: 0.9, endSec: null, text: 'je mets les warning à ON' },
    ]);
    expect(result.matches).toHaveLength(1);
    expect(result.matches[0].confidence).toBe('high');
    expect(result.matches[0].score).toBeGreaterThanOrEqual(75);
    expect(result.text).toContain('Synthèse des associations');
    expect(result.tableRows[0].confidence).toBe('high');
  });

  it('préfère le paramètre dont l’objet correspond', () => {
    const series = makeSeries(
      [
        row(0, 0, '0'),
        row(1, 500, '1'),
        row(2, 1500, '1', {
          did: '0300',
          parameterKey: '0xDA/0300',
          parameterName: 'Compresseur climatisation actif',
        }),
        row(3, 2000, '0', { did: '0300', parameterKey: '0xDA/0300', parameterName: 'Compresseur climatisation actif' }),
      ],
      [
        parameter('0xDA/02D2', '02D2', 'Feux de détresse allumés'),
        parameter('0xDA/0300', '0300', 'Compresseur climatisation actif'),
      ],
      4000,
    );
    // Une transition des feux arrive avant celle de la clim, mais l'annonce parle de clim.
    const rows = [
      row(0, 0, '0'),
      row(1, 500, '1'),
      row(2, 1000, '0'),
      { ...row(3, 1300, '0'), did: '0300', parameterKey: '0xDA/0300', parameterName: 'Compresseur climatisation actif' },
      { ...row(4, 1500, '1'), did: '0300', parameterKey: '0xDA/0300', parameterName: 'Compresseur climatisation actif' },
    ];
    const series2 = makeSeries(rows, series.parameters, 4000);
    const result = buildInterpretation(series2, [
      { startSec: 1.2, endSec: null, text: "j'allume la clim" },
    ]);
    expect(result.matches).toHaveLength(1);
    expect(result.matches[0].transition.parameterKey).toBe('0xDA/0300');
  });

  it('accepte un dictionnaire personnalisé et des synonymes par clé', () => {
    const custom = buildInterpretation(WARNING_SERIES, [
      { startSec: 0.9, endSec: null, text: 'je mets les girophares à ON' },
    ], {
      objectDictionary: [{ terms: ['girophare', 'girophares'], labelKeywords: ['detresse'] }],
    });
    expect(custom.matches[0].confidence).toBe('high');

    const synonyms = buildInterpretation(WARNING_SERIES, [
      { startSec: 0.9, endSec: null, text: 'je mets le truc à ON' },
    ], {
      objectSynonyms: { '0xDA/02D2': ['truc'] },
    });
    expect(synonyms.matches[0].confidence).toBe('high');
  });

  it('utilise une fenêtre adaptative et un override manuel', () => {
    expect(computeAdaptiveWindowSec(WARNING_SERIES)).toBe(6);
    expect(computeAdaptiveWindowSec(WARNING_SERIES, 12)).toBe(12);
    const slow = makeSeries(
      [
        row(0, 0, '0'),
        row(1, 5000, '1'),
        row(2, 10000, '0'),
      ],
      [parameter('0xDA/02D2', '02D2', 'Feux de détresse allumés')],
      11000,
    );
    expect(computeAdaptiveWindowSec(slow)).toBe(15);
  });

  it('filtre les oscillations transitoires de moins d’une seconde', () => {
    const glitch = makeSeries(
      [
        row(0, 0, '0'),
        row(1, 1000, '1'),
        row(2, 1400, '0'),
        row(3, 2500, '1'),
      ],
      [parameter('0xDA/02D2', '02D2', 'Feux de détresse allumés')],
      4000,
    );
    const result = buildInterpretation(glitch, []);
    expect(result.ignoredDebounces).toBe(2);
    expect(result.transitions).toHaveLength(1);
    expect(result.transitions[0].timeSec).toBeCloseTo(2.5, 3);
    expect(result.text).toContain('anti-rebond');
  });

  it('respecte le niveau cible d’une consigne numérique', () => {
    const series = makeSeries(
      [
        row(0, 0, '1', { did: '0400', parameterKey: '0xDA/0400', parameterName: 'Réglage climatisation' }),
        row(1, 1000, '3', { did: '0400', parameterKey: '0xDA/0400', parameterName: 'Réglage climatisation' }),
        row(2, 1100, '5', { did: '0400', parameterKey: '0xDA/0400', parameterName: 'Réglage climatisation' }),
      ],
      [parameter('0xDA/0400', '0400', 'Réglage climatisation')],
      4000,
    );
    const result = buildInterpretation(series, [
      { startSec: 0.9, endSec: null, text: 'je monte la clim à trois' },
    ]);
    expect(result.actions[0].targetValue).toBe(3);
    expect(result.matches).toHaveLength(1);
    expect(result.matches[0].transition.to).toBe('3');
  });

  it('conserve l’ordre des actions d’un même segment', () => {
    const series = makeSeries(
      [
        row(0, 0, '1'),
        row(1, 1000, '0'),
        row(2, 2000, '1'),
        row(3, 3000, '0'),
      ],
      [parameter('0xDA/02D2', '02D2', 'Feux de détresse allumés')],
      4000,
    );
    const result = buildInterpretation(series, [
      { startSec: 0.8, endSec: null, text: 'OFF, ON, OFF' },
    ]);
    expect(result.actions).toHaveLength(3);
    expect(result.matches).toHaveLength(3);
    const reactions = result.matches.map((match) => match.transition.timeSec);
    expect(reactions).toEqual([...reactions].sort((a, b) => a - b));
  });
});

describe('corpus de régression — analyse technique', () => {
  it('résume les états et durées', () => {
    const result = buildInterpretation(WARNING_SERIES, []);
    expect(result.stateSummaries.length).toBeGreaterThan(0);
    const summary = result.stateSummaries[0];
    expect(summary.states.map((state) => state.state)).toContain('1');
    const onState = summary.states.find((state) => state.state === '1');
    expect(onState?.episodes).toBe(1);
    expect(onState?.totalSec).toBeCloseTo(2, 3);
    expect(result.text).toContain('États et durées');
  });

  it('calcule les impacts sur les paramètres analogiques', () => {
    const series = makeSeries(
      [
        row(0, 0, '20', { did: '0500', parameterKey: '0xDA/0500', parameterName: 'Température batterie (°C)' }),
        row(1, 500, '20', { did: '0500', parameterKey: '0xDA/0500', parameterName: 'Température batterie (°C)' }),
        row(2, 1000, '20', { did: '0500', parameterKey: '0xDA/0500', parameterName: 'Température batterie (°C)' }),
        row(3, 2000, '24', { did: '0500', parameterKey: '0xDA/0500', parameterName: 'Température batterie (°C)' }),
        row(4, 3000, '24', { did: '0500', parameterKey: '0xDA/0500', parameterName: 'Température batterie (°C)' }),
      ],
      [parameter('0xDA/0500', '0500', 'Température batterie (°C)')],
      4000,
    );
    const result = buildInterpretation(series, [
      { startSec: 1.5, endSec: null, text: 'j’allume le chauffage' },
    ], { units: { '0xDA/0500': '°C' } });
    expect(result.analogSummaries).toHaveLength(1);
    expect(result.analogImpacts.length).toBeGreaterThan(0);
    expect(result.analogImpacts[0].delta).toBeGreaterThan(0);
    expect(result.text).toContain('Effets sur les paramètres analogiques');
    expect(result.text).toContain('4 °C');
  });

  it('calcule les latences globales et par type d’action', () => {
    const result = buildInterpretation(WARNING_SERIES, [
      { startSec: 0.9, endSec: null, text: 'je mets les warning à ON' },
      { startSec: 2.5, endSec: null, text: 'je les coupe OFF' },
    ]);
    expect(result.latencies.length).toBeGreaterThanOrEqual(2);
    expect(result.latencies[0].label).toBe('Global');
    expect(result.latencies[0].minSec).toBeLessThanOrEqual(result.latencies[0].medianSec);
    expect(result.text).toContain('Latences de réaction');
  });

  it('qualifie le mouvement GPS, détecte les arrêts et vérifie la cohérence', () => {
    const gpx = parseGpx(
      `<?xml version="1.0"?><gpx version="1.1"><trk><trkseg>
        <trkpt lat="45.00000" lon="6.00000"><time>1970-01-01T00:00:00Z</time></trkpt>
        <trkpt lat="45.00000" lon="6.00000"><time>1970-01-01T00:00:04Z</time></trkpt>
        <trkpt lat="45.00100" lon="6.00100"><time>1970-01-01T00:00:10Z</time></trkpt>
        <trkpt lat="45.00200" lon="6.00200"><time>1970-01-01T00:00:15Z</time></trkpt>
      </trkseg></trk></gpx>`,
      'test.gpx',
    );
    const result = buildInterpretation(WARNING_SERIES, [
      { startSec: 2.5, endSec: null, text: 'je coupe OFF' },
      { startSec: 3.5, endSec: null, text: 'j’allume le témoin' },
    ], {
      gps: { fileName: 'test.gpx', track: gpx, offsetSec: 1 },
      audioOffsetSec: 0.25,
    });
    expect(result.gpsStops.length).toBe(1);
    expect(result.gpsStops[0].startSec).toBeCloseTo(-1, 3);
    expect(result.text).toContain('Arrêts détectés : 1');
    expect(result.text).toContain('en roulant à');
    expect(result.text).toContain("à l'arrêt");
    expect(result.text).toContain('[OK]');
    expect(result.text).toContain('Offset audio appliqué : +0,25 s');
    expect(result.coherenceChecks.some((check) => check.level === 'warn')).toBe(true);
  });

  it('produit une synthèse en langage naturel et un tableau de synthèse', () => {
    const result = buildInterpretation(WARNING_SERIES, [
      { startSec: 0.9, endSec: null, text: 'je mets les warning à ON' },
    ]);
    expect(result.narrative).toContain('La capture corpus.csv');
    expect(result.text).toContain('Synthèse en langage naturel');
    expect(result.tableRows).toHaveLength(1);
    expect(result.tableRows[0].matched).toBe(true);
    expect(result.text).toContain('Synthèse des associations');
    expect(result.text).toContain('Confiance');
  });
});

describe('dictionnaire d’objets éditable', () => {
  it('parse et formate les entrées personnalisées', () => {
    const text = '# commentaire\nwarning, clignotant = feux de détresse\ntruc = compresseur';
    const entries = parseObjectDictionaryText(text);
    expect(entries).toEqual([
      { terms: ['warning', 'clignotant'], labelKeywords: ['feux de détresse'] },
      { terms: ['truc'], labelKeywords: ['compresseur'] },
    ]);
    expect(formatObjectDictionaryText(entries)).toBe(
      'warning, clignotant = feux de détresse\ntruc = compresseur',
    );
  });
});


describe('analyse enrichie — lexique et corrélations', () => {
  it('reconnaît les nouveaux verbes d’action et le vocabulaire automobile', () => {
    const doorSeries = makeSeries(
      [
        row(0, 0, '0', { did: '0600', parameterKey: '0xDA/0600', parameterName: 'Portière conducteur ouverte' }),
        row(1, 1000, '1', { did: '0600', parameterKey: '0xDA/0600', parameterName: 'Portière conducteur ouverte' }),
      ],
      [parameter('0xDA/0600', '0600', 'Portière conducteur ouverte')],
      4000,
    );
    const door = buildInterpretation(doorSeries, [
      { startSec: 0.4, endSec: null, text: "j'ouvre la portière conducteur" },
    ]);
    expect(door.matches).toHaveLength(1);
    expect(door.matches[0].confidence).toBe('high');

    const speedSeries = makeSeries(
      [
        row(0, 0, '0', { did: '0700', parameterKey: '0xDA/0700', parameterName: 'Vitesse véhicule' }),
        row(1, 500, '10', { did: '0700', parameterKey: '0xDA/0700', parameterName: 'Vitesse véhicule' }),
        row(2, 2000, '50', { did: '0700', parameterKey: '0xDA/0700', parameterName: 'Vitesse véhicule' }),
      ],
      [parameter('0xDA/0700', '0700', 'Vitesse véhicule')],
      4000,
    );
    const speed = buildInterpretation(speedSeries, [
      { startSec: 0.8, endSec: null, text: "j'accélère" },
    ]);
    expect(speed.actions[0].kind).toBe('up');
    expect(speed.matches).toHaveLength(1);
    expect(speed.matches[0].transition.parameterKey).toBe('0xDA/0700');
  });

  it('extrait une consigne numérique et l’associe au bon réglage', () => {
    const series = makeSeries(
      [
        row(0, 0, '1', { did: '0400', parameterKey: '0xDA/0400', parameterName: 'Réglage ventilation' }),
        row(1, 1000, '2', { did: '0400', parameterKey: '0xDA/0400', parameterName: 'Réglage ventilation' }),
        row(2, 2000, '3', { did: '0400', parameterKey: '0xDA/0400', parameterName: 'Réglage ventilation' }),
      ],
      [parameter('0xDA/0400', '0400', 'Réglage ventilation')],
      4000,
    );
    const result = buildInterpretation(series, [
      { startSec: 0.6, endSec: null, text: 'je mets la ventilation à 3' },
    ]);
    expect(result.actions).toHaveLength(1);
    expect(result.actions[0].targetValue).toBe(3);
    expect(result.matches).toHaveLength(1);
    expect(result.matches[0].transition.to).toBe('3');
  });

  it('signale les changements simultanés entre plusieurs paramètres', () => {
    const series = makeSeries(
      [
        row(0, 0, '0', { did: '02D2', parameterKey: '0xDA/02D2', parameterName: 'Feux de détresse allumés' }),
        row(1, 1000, '1', { did: '02D2', parameterKey: '0xDA/02D2', parameterName: 'Feux de détresse allumés' }),
        row(2, 1050, '0', { did: '0610', parameterKey: '0xDA/0610', parameterName: 'Clignotant gauche actif' }),
        row(3, 1100, '1', { did: '0610', parameterKey: '0xDA/0610', parameterName: 'Clignotant gauche actif' }),
      ],
      [
        parameter('0xDA/02D2', '02D2', 'Feux de détresse allumés'),
        parameter('0xDA/0610', '0610', 'Clignotant gauche actif'),
      ],
      4000,
    );
    const result = buildInterpretation(series, []);
    expect(result.text).toContain('Changements simultanés (corrélations possibles)');
    expect(result.text).toContain('2 changements en ≤ 0,8 s');
    expect(result.narrative).toContain('changements simultanés');
  });
});


describe('corrélations entre paramètres', () => {
  it('mesure les corrélations analogiques et les expose au rapport et au prompt IA', async () => {
    const rows: SeriesRow[] = [];
    for (let index = 0; index < 12; index++) {
      rows.push(
        row(index * 2, index * 1000, String(index), {
          did: '0700',
          parameterKey: '0xDA/0700',
          parameterName: 'Température batterie (°C)',
        }),
      );
      rows.push(
        row(index * 2 + 1, index * 1000, String(index * 2 + 10), {
          did: '0701',
          parameterKey: '0xDA/0701',
          parameterName: 'Température cellule (°C)',
        }),
      );
    }
    const series = makeSeries(
      rows,
      [
        parameter('0xDA/0700', '0700', 'Température batterie (°C)'),
        parameter('0xDA/0701', '0701', 'Température cellule (°C)'),
      ],
      rows[rows.length - 1].timestampMs + 1000,
    );
    const result = buildInterpretation(series, [], {
      units: { '0xDA/0700': '°C', '0xDA/0701': '°C' },
    });
    expect(result.analogCorrelations.length).toBeGreaterThan(0);
    const correlation = result.analogCorrelations[0];
    expect(correlation.coefficient).toBeGreaterThan(0.95);
    expect([correlation.keyA, correlation.keyB].sort()).toEqual(['0xDA/0700', '0xDA/0701']);
    expect(result.text).toContain('Corrélations entre paramètres (courbes analogiques)');
    expect(result.text).toContain('r = +1,00');
    expect(result.narrative).toContain('corrélation(s)');
    const { buildAiInterpretationMessages } = await import('../src/lib/interpretationAi');
    const messages = buildAiInterpretationMessages(series, [], result);
    expect(messages[1].content).toContain('CORRÉLATIONS ENTRE PARAMÈTRES ANALOGIQUES');
    expect(messages[1].content).toContain('Température batterie');
  });
});

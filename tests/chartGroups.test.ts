import { describe, expect, it } from 'vitest';
import { MIN_UNIT_CHART_GROUPS, groupVisibleCurvesByUnit } from '../src/lib/chartGroups';
import type { ParameterSeries } from '../src/lib/types';

function parameter(key: string, hasNumeric = true): ParameterSeries {
  return {
    key,
    ecu: key.slice(0, 2),
    did: key.slice(3).replace('-', ''),
    name: `Param ${key}`,
    points: [],
    min: 0,
    max: 1,
    hasNumeric,
    meanIntervalMs: null,
    medianIntervalMs: null,
  };
}

describe('groupVisibleCurvesByUnit', () => {
  it('regroupe uniquement les courbes calculées visibles par unité, sans unité en dernier', () => {
    const parameters = [
      parameter('DA-0129'),
      parameter('DB-9001'),
      parameter('DC-0100'),
      parameter('DD-0200'),
      parameter('DE-0300'),
      parameter('DF-0400'),
    ];
    const computed = new Map<string, ParameterSeries>([
      ['DA-0129', parameter('DA-0129')],
      ['DB-9001', parameter('DB-9001')],
      ['DC-0100', parameter('DC-0100')],
      ['DD-0200', parameter('DD-0200')],
      ['DF-0400', parameter('DF-0400', false)],
    ]);
    const groups = groupVisibleCurvesByUnit({
      parameters,
      calcKeys: new Set(['DA-0129', 'DB-9001', 'DC-0100', 'DD-0200', 'DE-0300', 'DF-0400']),
      computedByKey: computed,
      units: new Map([
        ['DA-0129', 'V'],
        ['DB-9001', 'A'],
        ['DC-0100', 'V'],
        ['DD-0200', '  '],
        ['DE-0300', 'A'],
        ['DF-0400', 'V'],
      ]),
    });

    expect(groups).toEqual([
      {
        id: 'unit:A',
        unit: 'A',
        label: 'A',
        parameterKeys: ['DB-9001'],
        curveCount: 1,
      },
      {
        id: 'unit:V',
        unit: 'V',
        label: 'V',
        parameterKeys: ['DA-0129', 'DC-0100'],
        curveCount: 2,
      },
      {
        id: 'unit:none',
        unit: '',
        label: 'Sans unité',
        parameterKeys: ['DD-0200'],
        curveCount: 1,
      },
    ]);
  });

  it('ignore les valeurs brutes et les calculs absents ou non numériques', () => {
    const parameters = [parameter('DA-0001'), parameter('DA-0002'), parameter('DA-0003')];
    const groups = groupVisibleCurvesByUnit({
      parameters,
      calcKeys: new Set(['DA-0002', 'DA-0003']),
      computedByKey: new Map([
        ['DA-0003', parameter('DA-0003')],
      ]),
      units: new Map([
        ['DA-0001', 'V'],
        ['DA-0002', 'V'],
        ['DA-0003', 'V'],
      ]),
    });
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({
      unit: 'V',
      parameterKeys: ['DA-0003'],
      curveCount: 1,
    });
  });

  it('retourne une liste vide sans courbe calculée visible', () => {
    expect(
      groupVisibleCurvesByUnit({
        parameters: [parameter('DA-0001')],
        calcKeys: new Set(),
        computedByKey: new Map(),
        units: new Map(),
      }),
    ).toEqual([]);
  });

  it('affiche un graphique par unité dès le premier groupe', () => {
    expect(MIN_UNIT_CHART_GROUPS).toBe(1);
  });
});

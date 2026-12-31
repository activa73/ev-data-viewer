import { describe, expect, it } from 'vitest';
import { groupVisibleCurvesByUnit } from '../src/lib/chartGroups';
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
  it('regroupe les courbes visibles par unité, sans unité en dernier', () => {
    const parameters = [
      parameter('DA-0129'),
      parameter('DB-9001'),
      parameter('DC-0100'),
      parameter('DD-0200'),
      parameter('DE-0300'),
    ];
    const computed = new Map<string, ParameterSeries>([
      ['DA-0129', parameter('DA-0129')],
      ['DC-0100', parameter('DC-0100')],
    ]);
    const groups = groupVisibleCurvesByUnit({
      parameters,
      rawKeys: new Set(['DB-9001', 'DC-0100', 'DD-0200', 'DE-0300']),
      calcKeys: new Set(['DA-0129', 'DC-0100']),
      computedByKey: computed,
      units: new Map([
        ['DA-0129', 'V'],
        ['DB-9001', 'A'],
        ['DC-0100', 'V'],
        ['DD-0200', '  '],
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
        curveCount: 3,
      },
      {
        id: 'unit:none',
        unit: '',
        label: 'Sans unité',
        parameterKeys: ['DD-0200', 'DE-0300'],
        curveCount: 2,
      },
    ]);
  });

  it('ignore les courbes masquées ou non numériques', () => {
    const parameters = [parameter('DA-0001', false), parameter('DA-0002', true)];
    const groups = groupVisibleCurvesByUnit({
      parameters,
      rawKeys: new Set(['DA-0001', 'DA-0002']),
      calcKeys: new Set(['DA-0001']),
      computedByKey: new Map([['DA-0001', parameter('DA-0001', false)]]),
      units: new Map([
        ['DA-0001', 'V'],
        ['DA-0002', 'V'],
      ]),
    });
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({
      unit: 'V',
      parameterKeys: ['DA-0002'],
      curveCount: 1,
    });
  });

  it('retourne une liste vide sans courbe visible', () => {
    expect(
      groupVisibleCurvesByUnit({
        parameters: [parameter('DA-0001')],
        rawKeys: new Set(),
        calcKeys: new Set(),
        computedByKey: new Map(),
        units: new Map(),
      }),
    ).toEqual([]);
  });
});

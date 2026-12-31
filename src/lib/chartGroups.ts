import type { ParameterSeries } from './types';

export interface UnitCurveGroup {
  /** Identifiant stable du groupe (`unit:<unité>` ou `unit:none`). */
  id: string;
  /** Unité normalisée (chaîne vide pour les courbes sans unité). */
  unit: string;
  /** Libellé affiché dans l'en-tête du graphique. */
  label: string;
  /** Clés des paramètres ayant au moins une courbe visible dans ce groupe. */
  parameterKeys: string[];
  /** Nombre de courbes visibles (brut + calculé). */
  curveCount: number;
}

export interface UnitGroupingInput {
  parameters: readonly ParameterSeries[];
  rawKeys: ReadonlySet<string>;
  calcKeys: ReadonlySet<string>;
  computedByKey: ReadonlyMap<string, ParameterSeries>;
  units: ReadonlyMap<string, string>;
}

/**
 * Regroupe les courbes réellement visibles et numériques par unité.
 *
 * - un paramètre peut contribuer une courbe brute, calculée ou les deux ;
 * - l'unité est celle saisie dans le tableau (colonne Unité) pour le couple
 *   ECU/DID ;
 * - les courbes sans unité forment un groupe « Sans unité », placé en dernier ;
 * - les groupes sont triés par unité pour garder un ordre stable.
 */
export function groupVisibleCurvesByUnit(input: UnitGroupingInput): UnitCurveGroup[] {
  const groups = new Map<string, UnitCurveGroup>();
  for (const parameter of input.parameters) {
    const rawVisible = input.rawKeys.has(parameter.key) && parameter.hasNumeric;
    const computed = input.computedByKey.get(parameter.key);
    const calcVisible =
      input.calcKeys.has(parameter.key) && computed?.hasNumeric === true;
    if (!rawVisible && !calcVisible) continue;

    const unit = (input.units.get(parameter.key) ?? '').trim();
    const id = unit === '' ? 'unit:none' : `unit:${unit}`;
    let group = groups.get(id);
    if (!group) {
      group = {
        id,
        unit,
        label: unit === '' ? 'Sans unité' : unit,
        parameterKeys: [],
        curveCount: 0,
      };
      groups.set(id, group);
    }
    group.parameterKeys.push(parameter.key);
    group.curveCount += (rawVisible ? 1 : 0) + (calcVisible ? 1 : 0);
  }

  return [...groups.values()].sort((a, b) => {
    if (a.unit === '') return b.unit === '' ? 0 : 1;
    if (b.unit === '') return -1;
    return a.unit.localeCompare(b.unit, 'fr', { sensitivity: 'base' });
  });
}

/**
 * Nombre de groupes distincts nécessaires pour afficher les graphiques par
 * unité : en dessous de deux, le graphique principal suffit.
 */
export const MIN_UNIT_CHART_GROUPS = 2;

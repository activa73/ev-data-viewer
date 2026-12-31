import type { ParameterSeries } from './types';

export interface UnitCurveGroup {
  /** Identifiant stable du groupe (`unit:<unité>` ou `unit:none`). */
  id: string;
  /** Unité normalisée (chaîne vide pour les courbes sans unité). */
  unit: string;
  /** Libellé affiché dans l'en-tête du graphique. */
  label: string;
  /** Clés des paramètres ayant une courbe calculée visible dans ce groupe. */
  parameterKeys: string[];
  /** Nombre de courbes calculées visibles. */
  curveCount: number;
}

export interface UnitGroupingInput {
  parameters: readonly ParameterSeries[];
  calcKeys: ReadonlySet<string>;
  computedByKey: ReadonlyMap<string, ParameterSeries>;
  units: ReadonlyMap<string, string>;
}

/**
 * Regroupe les courbes **calculées** visibles et numériques par unité.
 *
 * Les valeurs brutes ne sont pas réparties par unité : une valeur brute n'a de
 * sens qu'accompagnée de sa formule de conversion. Elles restent uniquement sur
 * le graphique principal, tandis que les courbes calculées sont uniquement
 * tracées dans les graphiques par unité.
 *
 * - l'unité est celle saisie dans le tableau (colonne Unité) pour le couple
 *   ECU/DID ;
 * - les courbes calculées sans unité forment un groupe « Sans unité », placé en
 *   dernier ;
 * - les groupes sont triés par unité pour garder un ordre stable.
 */
export function groupVisibleCurvesByUnit(input: UnitGroupingInput): UnitCurveGroup[] {
  const groups = new Map<string, UnitCurveGroup>();
  for (const parameter of input.parameters) {
    const computed = input.computedByKey.get(parameter.key);
    const calcVisible =
      input.calcKeys.has(parameter.key) && computed?.hasNumeric === true;
    if (!calcVisible) continue;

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
    group.curveCount += 1;
  }

  return [...groups.values()].sort((a, b) => {
    if (a.unit === '') return b.unit === '' ? 0 : 1;
    if (b.unit === '') return -1;
    return a.unit.localeCompare(b.unit, 'fr', { sensitivity: 'base' });
  });
}

/**
 * Nombre de groupes distincts nécessaires pour afficher les graphiques par
 * unité : les courbes calculées n'étant plus tracées sur le graphique
 * principal, un seul groupe (une seule unité sélectionnée) suffit.
 */
export const MIN_UNIT_CHART_GROUPS = 1;

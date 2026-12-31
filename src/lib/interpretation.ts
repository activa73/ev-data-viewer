import { formatNumber } from './format';
import { evaluateFormula, formatComputedValue } from './formula';
import { gpxPositionAt, haversineMeters, type GpxTrack } from './gpx';
import { formatClock, formatTimestampLocal } from './time';
import type { TranscriptSegment } from './transcript';
import type { SeriesData } from './types';
import type { EcuEntry, VehicleSettings } from './vehicleSettings';

/** Reconnaît un rapport d'interprétation exporté (`_Interpretation.txt`). */
export function isInterpretationReport(fileName: string, content: string): boolean {
  if (/_Interpretation\.txt$/i.test(fileName)) return true;
  return content.replace(/^\uFEFF/, '').trimStart().startsWith('Interprétation du test');
}

export interface InterpretationGpsInput {
  fileName: string;
  track: GpxTrack;
  /** Décalage appliqué : temps GPX = début CSV + (temps relatif CSV + offsetSec). */
  offsetSec?: number;
}

export interface InterpretationContext {
  vehicle?: VehicleSettings;
  ecus?: EcuEntry[];
  /** Formules par clé de paramètre (ECU/DID). */
  formulas?: Record<string, string>;
  /** Unités par clé de paramètre (ECU/DID). */
  units?: Record<string, string>;
  /** Trace GPS synchronisée avec la capture. */
  gps?: InterpretationGpsInput | null;
}

export type TransitionKind = 'on' | 'off' | 'up' | 'down' | 'change';
export type ActionKind = 'on' | 'off' | 'up' | 'down';

export interface DetectedTransition {
  timeSec: number;
  parameterKey: string;
  parameterLabel: string;
  from: string;
  to: string;
  kind: TransitionKind;
}

export interface DetectedAction {
  timeSec: number;
  kind: ActionKind;
  token: string;
  segmentText: string;
}

export interface InterpretationMatch {
  action: DetectedAction;
  transition: DetectedTransition;
  deltaSec: number;
}

export interface AnalogSummary {
  label: string;
  mean: number;
  min: number;
  max: number;
  count: number;
  unit: string;
}

export interface InterpretationResult {
  text: string;
  transitions: DetectedTransition[];
  actions: DetectedAction[];
  matches: InterpretationMatch[];
  analogSummaries: AnalogSummary[];
}

const CORRELATION_WINDOW_SEC = 10;
const CORRELATION_TOLERANCE_BEFORE_SEC = 1;

const ACTION_RE =
  /\b(?:on|off|allume\w*|allum[ée]\w*|éteins?|éteint\w*|éteindre|eteins?|eteint\w*|coupe\w*|active\w*|désactive\w*|desactive\w*|ouvre\w*|ferme\w*|arrête\w*|arrete\w*|monte\w*|augmente\w*|baisse\w*|diminue\w*|stop|marche)\b/gi;

const ANALOG_NAME_RE =
  /%|°[CF]|\b(?:V|mV|A|mA|W|kW|kWh|Ah|Nm|bar|Hz|Pa|tr\/min)\b|\b(?:vitesse|tension|température|temperature|courant|puissance|autonomie|pression|régime|regime|niveau batterie|soc)\b/i;

function classifyAction(token: string): ActionKind | null {
  const value = token.toLowerCase();
  if (
    value === 'on' ||
    value.startsWith('allum') ||
    value.startsWith('active') ||
    value.startsWith('ouvre') ||
    value === 'marche'
  ) {
    return 'on';
  }
  if (
    value === 'off' ||
    value === 'stop' ||
    value.startsWith('éte') ||
    value.startsWith('ete') ||
    value.startsWith('coupe') ||
    value.startsWith('désactive') ||
    value.startsWith('desactive') ||
    value.startsWith('ferme') ||
    value.startsWith('arrêt') ||
    value.startsWith('arrete')
  ) {
    return 'off';
  }
  if (value.startsWith('monte') || value.startsWith('augmente')) return 'up';
  if (value.startsWith('baisse') || value.startsWith('diminue')) return 'down';
  return null;
}

function classifyTransition(
  from: string,
  to: string,
  fromValue: number | null,
  toValue: number | null,
): TransitionKind {
  const fromNum = fromValue ?? Number(from.replace(',', '.'));
  const toNum = toValue ?? Number(to.replace(',', '.'));
  if (Number.isFinite(fromNum) && Number.isFinite(toNum)) {
    if (fromNum === 0 && toNum !== 0) return 'on';
    if (fromNum !== 0 && toNum === 0) return 'off';
    if (toNum > fromNum) return 'up';
    if (toNum < fromNum) return 'down';
  }
  return 'change';
}

function compatible(action: ActionKind, transition: TransitionKind): boolean {
  if (action === 'on') return transition === 'on' || transition === 'up';
  if (action === 'off') return transition === 'off' || transition === 'down';
  if (action === 'up') return transition === 'up' || transition === 'on';
  return transition === 'down' || transition === 'off';
}

function actionLabel(kind: ActionKind): string {
  switch (kind) {
    case 'on':
      return 'ON';
    case 'off':
      return 'OFF';
    case 'up':
      return 'HAUSSE';
    default:
      return 'BAISSE';
  }
}

function formatSigned(seconds: number): string {
  const sign = seconds >= 0 ? '+' : '';
  return `${sign}${seconds.toFixed(2).replace('.', ',')} s`;
}

function formatRate(value: number): string {
  return value.toLocaleString('fr-FR', { maximumFractionDigits: 1 });
}

function formatGpsDistance(meters: number): string {
  if (meters < 1000) {
    return `${Math.round(meters).toLocaleString('fr-FR')} m`;
  }
  return `${(meters / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} km`;
}

function formatGpsSpeed(metersPerSecond: number): string {
  const kmh = metersPerSecond * 3.6;
  return `${kmh.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} km/h`;
}

function formatCoordinate(lat: number, lon: number): string {
  return `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
}

function computeGpsSpeeds(track: GpxTrack): {
  average: number | null;
  max: number | null;
} {
  if (!track.hasTimestamps || track.durationSec <= 0) return { average: null, max: null };
  const average = track.distanceMeters / track.durationSec;
  let max: number | null = null;
  const timed = track.timedPoints;
  for (let index = 1; index < timed.length; index++) {
    const before = timed[index - 1];
    const after = timed[index];
    if (before.segment !== after.segment) continue;
    const dt = (after.timeMs - before.timeMs) / 1000;
    if (dt <= 0) continue;
    const speed = haversineMeters(before.lat, before.lon, after.lat, after.lon) / dt;
    if (max == null || speed > max) max = speed;
  }
  return { average, max };
}

function normalizeEcuAddress(value: string): string {
  return value.trim().replace(/^0x/i, '').toUpperCase();
}

function formatEcuLine(address: string, ecu: EcuEntry | undefined): string {
  if (!ecu) {
    return `- ECU ${address} — informations calculateur indisponibles (chargez le fichier des calculateurs dans Paramètres).`;
  }
  const details: string[] = [];
  if (ecu.bus) details.push(ecu.bus);
  if (ecu.supplier) details.push(`fournisseur ${ecu.supplier}`);
  if (ecu.softwareVersion) details.push(`version logicielle ${ecu.softwareVersion}`);
  if (ecu.partNumber) details.push(`réf. pièce / étalonnage ${ecu.partNumber}`);
  const suffix = details.length > 0 ? ` (${details.join(' · ')})` : '';
  return `- ECU ${address} — ${ecu.name}${suffix}`;
}

export function buildInterpretation(
  series: SeriesData,
  segments: TranscriptSegment[],
  context: InterpretationContext = {},
): InterpretationResult {
  const durationSec = series.durationMs / 1000;
  const rate = durationSec > 0 ? series.rows.length / durationSec : 0;

  const rowsByParameter = new Map<string, typeof series.rows>();
  for (const row of series.rows) {
    const key = row.parameterKey || `${row.ecu}/${row.did}`;
    const list = rowsByParameter.get(key);
    if (list) list.push(row);
    else rowsByParameter.set(key, [row]);
  }

  const transitions: DetectedTransition[] = [];
  const parameterLabels: string[] = [];
  const analogSummaries: AnalogSummary[] = [];
  let calculatedParameters = 0;
  for (const [key, rows] of rowsByParameter) {
    const first = rows[0];
    const explicit = series.parameters.find((parameter) => parameter.key === key)?.name;
    const label = `${first.ecu}/${first.did} ${first.parameterName || explicit || key}`;
    const formula = (context.formulas?.[key] ?? '').trim();
    const unit = (context.units?.[key] ?? '').trim();
    if (formula) calculatedParameters++;
    parameterLabels.push(
      formula ? `${label} — calculé (${formula}${unit ? `, unité ${unit}` : ''})` : label,
    );
    let previous: { value: string; numeric: number | null } | null = null;
    const numericValues: number[] = [];
    for (const row of rows) {
      const raw = row.rawValue.trim();
      if (!raw || raw === '—') continue;
      let value = raw;
      let numeric: number | null = row.value;
      if (numeric == null) {
        const parsed = Number(raw.replace(',', '.'));
        numeric = Number.isFinite(parsed) ? parsed : null;
      }
      if (formula) {
        const evaluated = evaluateFormula(formula, {
          raw: row.value,
          hex: row.value,
          dataHex: row.dataHex,
        });
        if (evaluated.ok && evaluated.value != null) {
          value = `${formatComputedValue(evaluated.value)}${unit ? ` ${unit}` : ''}`;
          numeric = evaluated.value;
        }
      }
      if (numeric != null && Number.isFinite(numeric)) numericValues.push(numeric);
      if (previous && (previous.numeric !== numeric || previous.value !== value)) {
        const changed =
          previous.numeric != null && numeric != null
            ? previous.numeric !== numeric
            : previous.value !== value;
        if (changed) {
          transitions.push({
            timeSec: (row.timestampMs - series.startMs) / 1000,
            parameterKey: key,
            parameterLabel: label,
            from: previous.value,
            to: value,
            kind: classifyTransition(previous.value, value, previous.numeric, numeric),
          });
        }
      }
      previous = { value, numeric };
    }
    if (numericValues.length >= 2) {
      const distinct = new Set(numericValues.map((entry) => Math.round(entry * 1e9) / 1e9));
      const purelyBinary = [...distinct].every((entry) => entry === 0 || entry === 1);
      const analogHint = Boolean(formula || unit || ANALOG_NAME_RE.test(label));
      if (analogHint || (!purelyBinary && distinct.size >= 2)) {
        const total = numericValues.reduce((sum, entry) => sum + entry, 0);
        analogSummaries.push({
          label,
          mean: total / numericValues.length,
          min: Math.min(...numericValues),
          max: Math.max(...numericValues),
          count: numericValues.length,
          unit,
        });
      }
    }
  }
  transitions.sort((a, b) => a.timeSec - b.timeSec);

  const actions: DetectedAction[] = [];
  for (const segment of [...segments].sort((a, b) => a.startSec - b.startSec)) {
    const text = segment.text.trim();
    if (!text) continue;
    ACTION_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = ACTION_RE.exec(text)) !== null) {
      const kind = classifyAction(match[0]);
      if (kind) {
        actions.push({
          timeSec: segment.startSec,
          kind,
          token: match[0],
          segmentText: text,
        });
      }
    }
  }

  const usedTransitions = new Set<DetectedTransition>();
  const matches: InterpretationMatch[] = [];
  for (const action of actions) {
    const transition = transitions.find(
      (candidate) =>
        !usedTransitions.has(candidate) &&
        compatible(action.kind, candidate.kind) &&
        candidate.timeSec >= action.timeSec - CORRELATION_TOLERANCE_BEFORE_SEC &&
        candidate.timeSec <= action.timeSec + CORRELATION_WINDOW_SEC,
    );
    if (!transition) continue;
    usedTransitions.add(transition);
    matches.push({
      action,
      transition,
      deltaSec: transition.timeSec - action.timeSec,
    });
  }

  const gps = context.gps ?? null;
  const gpsOffsetSec = gps?.offsetSec ?? 0;
  const gpsPositionAtMaster = (timeSec: number) => {
    if (!gps || !gps.track.hasTimestamps) return null;
    const targetMs = series.startMs + (timeSec + gpsOffsetSec) * 1000;
    return gpxPositionAt(gps.track, targetMs);
  };

  const lines: string[] = [];
  lines.push(`Interprétation du test — ${series.fileName}`);
  lines.push('');

  const vehicle = context.vehicle;
  const vehicleLines: string[] = [];
  if (vehicle) {
    const entries: Array<[string, string]> = [
      ['Année', vehicle.year],
      ['Modèle', vehicle.model],
      ['Finition', vehicle.trim],
      ['Batterie', vehicle.battery],
      ['Pays', vehicle.country],
      ['Dongle OBD2', vehicle.dongle],
    ];
    for (const [label, value] of entries) {
      if (value.trim()) vehicleLines.push(`- ${label} : ${value.trim()}`);
    }
  }
  lines.push('Véhicule');
  if (vehicleLines.length > 0) {
    lines.push(...vehicleLines);
  } else {
    lines.push('- Informations véhicule non renseignées (menu Paramètres).');
  }
  lines.push('');

  const involvedAddresses: string[] = [];
  const seenAddresses = new Set<string>();
  for (const row of series.rows) {
    const address = normalizeEcuAddress(row.ecu);
    if (!address || seenAddresses.has(address)) continue;
    seenAddresses.add(address);
    involvedAddresses.push(address);
  }
  const ecus = context.ecus ?? [];
  lines.push('Calculateurs concernés');
  if (involvedAddresses.length === 0) {
    lines.push('- Aucun ECU identifié dans les données.');
  } else {
    for (const address of involvedAddresses) {
      const matchingRow = series.rows.find(
        (row) => normalizeEcuAddress(row.ecu) === address,
      );
      const ecu =
        ecus.find((entry) => normalizeEcuAddress(entry.address) === address) ??
        ecus.find(
          (entry) =>
            !!matchingRow?.ecuName &&
            entry.name.toUpperCase() === matchingRow.ecuName.trim().toUpperCase(),
        );
      lines.push(formatEcuLine(address, ecu));
    }
  }
  lines.push('');

  lines.push('Données analysées');
  lines.push(`- Durée : ${formatClock(durationSec)}`);
  lines.push(
    `- Mesures : ${series.rows.length} (${formatRate(rate)} mesures/s)`,
  );
  lines.push(`- Paramètres suivis : ${series.parameters.length}`);
  if (calculatedParameters > 0) {
    lines.push(`- Valeurs calculées utilisées : ${calculatedParameters} paramètre(s) avec formule`);
  }
  for (const label of parameterLabels) {
    lines.push(`  · ${label}`);
  }
  if (analogSummaries.length > 0) {
    lines.push('');
    lines.push('Valeurs moyennes (paramètres analogiques)');
    const headers = ['Paramètre', 'Moyenne', 'Min', 'Max', 'Nb mesures'];
    const rows = analogSummaries.map((summary) => {
      const suffix = summary.unit ? ` ${summary.unit}` : '';
      return [
        summary.label,
        `${formatNumber(summary.mean)}${suffix}`,
        `${formatNumber(summary.min)}${suffix}`,
        `${formatNumber(summary.max)}${suffix}`,
        String(summary.count),
      ];
    });
    const widths = headers.map((header, index) =>
      Math.max(header.length, ...rows.map((row) => row[index].length)),
    );
    const formatRow = (cells: string[]): string =>
      cells
        .map((cell, index) =>
          index === cells.length - 1 ? cell : cell.padEnd(widths[index]),
        )
        .join('  ')
        .trimEnd();
    lines.push(formatRow(headers));
    lines.push(formatRow(widths.map((width) => '-'.repeat(width))));
    for (const row of rows) lines.push(formatRow(row));
  }
  lines.push('');
  lines.push('Trajet GPS');
  if (!gps) {
    lines.push('- Aucun fichier GPX chargé : interprétation limitée aux données OBD et au transcript.');
  } else {
    const track = gps.track;
    const timed = track.timedPoints;
    lines.push(
      `- Fichier : ${gps.fileName} — ${track.points.length} point(s)${
        track.hasTimestamps
          ? ` dont ${timed.length} horodaté(s)`
          : ' (horodatages absents)'
      }`,
    );
    lines.push(`- Distance : ${formatGpsDistance(track.distanceMeters)}`);
    if (track.hasTimestamps && track.startTimeMs != null && track.endTimeMs != null) {
      lines.push(
        `- Durée de la trace : ${formatClock(track.durationSec)} (${formatTimestampLocal(track.startTimeMs)} → ${formatTimestampLocal(track.endTimeMs)})`,
      );
      const speeds = computeGpsSpeeds(track);
      if (speeds.average != null) {
        const maxPart = speeds.max != null ? ` · maximale ${formatGpsSpeed(speeds.max)}` : '';
        lines.push(`- Vitesse : moyenne ${formatGpsSpeed(speeds.average)}${maxPart}`);
      }
      const elevations = track.points
        .map((point) => point.ele)
        .filter((ele): ele is number => ele != null && Number.isFinite(ele));
      if (elevations.length > 0) {
        lines.push(
          `- Altitude : min ${Math.round(Math.min(...elevations))} m · max ${Math.round(Math.max(...elevations))} m`,
        );
      }
      const sign = gpsOffsetSec > 0 ? '+' : '';
      lines.push(
        `- Synchronisation : décalage GPX ${sign}${gpsOffsetSec.toFixed(2).replace('.', ',')} s par rapport à la capture`,
      );
      const first = timed[0];
      const last = timed[timed.length - 1];
      lines.push(
        `- Départ : ${formatCoordinate(first.lat, first.lon)}${
          first.ele != null ? ` (${Math.round(first.ele)} m)` : ''
        } · Arrivée : ${formatCoordinate(last.lat, last.lon)}${
          last.ele != null ? ` (${Math.round(last.ele)} m)` : ''
        }`,
      );
    } else {
      lines.push(
        '- Horodatages absents : la corrélation temporelle du trajet avec la capture est impossible.',
      );
    }
  }
  lines.push('');
  lines.push('Chronologie des changements');
  if (transitions.length === 0) {
    lines.push("- Aucun changement d'état détecté sur la période analysée.");
  } else {
    for (const transition of transitions) {
      lines.push(
        `- ${formatClock(transition.timeSec)} — ${transition.parameterLabel} : ${transition.from} → ${transition.to}`,
      );
    }
  }
  lines.push('');
  lines.push('Annonces du transcript');
  if (segments.length === 0) {
    lines.push('- Aucun transcript disponible : analyse limitée aux données.');
  } else if (actions.length === 0) {
    lines.push("- Aucune action explicite détectée dans le transcript.");
  } else {
    const matchByAction = new Map<DetectedAction, InterpretationMatch>();
    for (const match of matches) matchByAction.set(match.action, match);
    for (const action of actions) {
      const match = matchByAction.get(action);
      const position = gpsPositionAtMaster(action.timeSec);
      const gpsNote = position
        ? ` · GPS ${formatCoordinate(position.lat, position.lon)}${
            position.ele != null ? ` (${Math.round(position.ele)} m)` : ''
          } · ${formatGpsDistance(position.distanceMeters)} du départ`
        : '';
      const head = `- ${formatClock(action.timeSec)} — ${actionLabel(action.kind)} (« ${action.segmentText} »)${gpsNote}`;
      if (match) {
        lines.push(
          `${head} → ${formatClock(match.transition.timeSec)} ${match.transition.parameterLabel} : ${match.transition.from} → ${match.transition.to} (décalage ${formatSigned(match.deltaSec)}).`,
        );
      } else {
        lines.push(`${head} → aucune transition correspondante dans la fenêtre analysée.`);
      }
    }
  }
  lines.push('');
  lines.push('Conclusion');
  if (actions.length > 0) {
    if (matches.length === actions.length) {
      lines.push(
        `- Les ${actions.length} annonce(s) d'action sont associées à un changement d'état cohérent (${matches.length}/${actions.length}).`,
      );
    } else if (matches.length > 0) {
      lines.push(
        `- ${matches.length} annonce(s) sur ${actions.length} sont associées à un changement d'état cohérent.`,
      );
    } else {
      lines.push(
        "- Aucune annonce du transcript n'a pu être reliée à un changement d'état dans la fenêtre analysée.",
      );
    }
    const unexplained = transitions.length - usedTransitions.size;
    if (unexplained > 0) {
      lines.push(
        `- ${unexplained} changement(s) observé(s) ne sont pas associés à une annonce du transcript.`,
      );
    } else if (transitions.length > 0) {
      lines.push("- Tous les changements observés sont cohérents avec les annonces.");
    }
  } else if (transitions.length > 0) {
    lines.push(
      `- Le test présente ${transitions.length} changement(s) d'état, sans transcript pour les relier à des actions annoncées.`,
    );
  } else {
    lines.push("- Aucun changement d'état n'a été détecté pendant la période analysée.");
  }
  lines.push(
    `- Limites : analyse locale par règles (mots-clés et fenêtre de corrélation de ${CORRELATION_WINDOW_SEC} s), cadence de ${formatRate(rate)} mesures/s${calculatedParameters > 0 ? ', valeurs calculées via les formules saisies' : ''}${gps ? ', positions GPS interpolées sur la trace synchronisée' : ', aucune donnée GPS fournie'}.`,
  );

  return { text: lines.join('\n'), transitions, actions, matches, analogSummaries };
}

import type { InterpretationContext, InterpretationResult } from './interpretation';
import { formatClock } from './time';
import type { TranscriptSegment } from './transcript';
import type { SeriesData } from './types';

export const AI_INTERPRETATION_MODEL = 'onnx-community/Qwen2.5-0.5B-Instruct';

export interface AiChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

function clip(text: string, max: number): string {
  const trimmed = text.replace(/\s+/g, ' ').trim();
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max - 1)}…`;
}

function formatNumberFr(value: number, digits = 2): string {
  return value.toLocaleString('fr-FR', { maximumFractionDigits: digits });
}

/**
 * Prépare les faits structurés de l'interprétation déterministe pour le LLM local.
 * Le modèle reçoit uniquement des faits calculés (aucune invention de données).
 */
export function buildAiInterpretationMessages(
  series: SeriesData,
  segments: TranscriptSegment[],
  result: InterpretationResult,
  context: InterpretationContext = {},
): AiChatMessage[] {
  const lines: string[] = [];
  const durationSec = series.durationMs / 1000;
  const rate = durationSec > 0 ? series.rows.length / durationSec : 0;
  lines.push('FAITS STRUCTURÉS DE LA CAPTURE OBD');
  lines.push(
    `Fichier: ${series.fileName} | durée: ${formatClock(durationSec)} | mesures: ${series.rows.length} | paramètres: ${series.parameters.length} | cadence: ${formatNumberFr(rate, 1)} mesures/s`,
  );
  const vehicle = context.vehicle;
  if (vehicle) {
    const vehicleParts = [
      vehicle.year && `année ${vehicle.year}`,
      vehicle.model && `modèle ${vehicle.model}`,
      vehicle.trim && `finition ${vehicle.trim}`,
      vehicle.version && `version ${vehicle.version}`,
      vehicle.battery && `batterie ${vehicle.battery}`,
      vehicle.dongle && `dongle ${vehicle.dongle}`,
    ].filter(Boolean);
    if (vehicleParts.length > 0) lines.push(`Véhicule: ${vehicleParts.join(' · ')}`);
  }

  lines.push('');
  lines.push('PARAMÈTRES SUIVIS (ECU/DID — nom — unité/formule)');
  const parameters = series.parameters.slice(0, 80);
  for (const parameter of parameters) {
    const unit = (context.units?.[parameter.key] ?? '').trim();
    const formula = (context.formulas?.[parameter.key] ?? '').trim();
    const extras = [
      unit ? `unité=${unit}` : '',
      formula ? `formule=${formula}` : '',
    ].filter(Boolean);
    lines.push(
      `- ${parameter.ecu}/${parameter.did} ${clip(parameter.name, 90)}${extras.length > 0 ? ` (${extras.join(', ')})` : ''}`,
    );
  }
  if (series.parameters.length > parameters.length) {
    lines.push(`- … ${series.parameters.length - parameters.length} autre(s) paramètre(s)`);
  }

  lines.push('');
  lines.push('ACTIONS DU TRANSCRIPT ET ASSOCIATIONS DÉTERMINISTES');
  const matchByAction = new Map(result.matches.map((match) => [match.action, match]));
  const actions = result.actions.slice(0, 100);
  for (const action of actions) {
    const meta = [
      action.negated ? 'négation' : '',
      action.tense !== 'present' ? action.tense : '',
      action.targetValue != null ? `consigne=${formatNumberFr(action.targetValue)}` : '',
    ].filter(Boolean);
    const match = matchByAction.get(action);
    const tail = match
      ? ` → ${formatClock(match.transition.timeSec)} ${clip(match.transition.parameterLabel, 80)} : ${clip(match.transition.from, 20)} → ${clip(match.transition.to, 20)} (Δt ${match.deltaSec >= 0 ? '+' : ''}${match.deltaSec.toFixed(2)} s, confiance ${match.confidence}, score ${formatNumberFr(match.score, 0)})`
      : action.negated
        ? ' → ignorée (négation)'
        : ' → aucune transition associée';
    lines.push(
      `- ${formatClock(action.timeSec)} [${action.kind.toUpperCase()}] « ${clip(action.segmentText, 130)} »${meta.length > 0 ? ` (${meta.join(', ')})` : ''}${tail}`,
    );
  }
  if (result.actions.length > actions.length) {
    lines.push(`- … ${result.actions.length - actions.length} autre(s) action(s)`);
  }
  if (segments.length === 0) lines.push('- Aucun transcript fourni.');

  lines.push('');
  lines.push('TRANSITIONS OBSERVÉES');
  const matchedTransitions = new Set(result.matches.map((match) => match.transition));
  const transitions = result.transitions.slice(0, 140);
  for (const transition of transitions) {
    lines.push(
      `- ${formatClock(transition.timeSec)} ${transition.parameterDid} ${clip(transition.parameterName, 70)} : ${clip(transition.from, 20)} → ${clip(transition.to, 20)} [${transition.kind}]${matchedTransitions.has(transition) ? ' (associée)' : ''}`,
    );
  }
  if (result.unexplainedTransitions.length > 0) {
    lines.push(`- ${result.unexplainedTransitions.length} transition(s) sans annonce du transcript.`);
  }

  if (result.analogSummaries.length > 0) {
    lines.push('');
    lines.push('STATISTIQUES DES PARAMÈTRES ANALOGIQUES');
    for (const summary of result.analogSummaries.slice(0, 50)) {
      const suffix = summary.unit ? ` ${summary.unit}` : '';
      lines.push(
        `- ${summary.parameterDid} ${clip(summary.name, 70)} : moyenne ${formatNumberFr(summary.mean)}${suffix}, min ${formatNumberFr(summary.min)}${suffix}, max ${formatNumberFr(summary.max)}${suffix}, n=${summary.count}`,
      );
    }
  }

  if (result.analogImpacts.length > 0) {
    lines.push('');
    lines.push('VARIATIONS ANALOGIQUES AUTOUR DES ACTIONS');
    for (const impact of result.analogImpacts.slice(0, 40)) {
      const suffix = impact.unit ? ` ${impact.unit}` : '';
      lines.push(
        `- ${formatClock(impact.timeSec)} après « ${clip(impact.actionSegment, 80)} » : ${clip(impact.parameterLabel, 80)} ${formatNumberFr(impact.beforeMean)}${suffix} → ${formatNumberFr(impact.afterMean)}${suffix} (Δ ${impact.delta >= 0 ? '+' : ''}${formatNumberFr(impact.delta)}${suffix})`,
      );
    }
  }

  if (result.stateSummaries.length > 0) {
    lines.push('');
    lines.push('ÉTATS ET DURÉES');
    for (const summary of result.stateSummaries.slice(0, 30)) {
      const states = summary.states
        .slice(0, 4)
        .map(
          (state) =>
            `${clip(state.state, 24)}: ${formatClock(state.totalSec)} (${state.episodes}×)`,
        )
        .join(' ; ');
      lines.push(`- ${summary.parameterDid} ${clip(summary.name, 60)} : ${states}`);
    }
  }

  if (result.latencies.length > 0) {
    lines.push('');
    lines.push('LATENCES DE RÉACTION');
    for (const latency of result.latencies.slice(0, 8)) {
      lines.push(
        `- ${latency.label} (n=${latency.count}) : médiane ${latency.medianSec.toFixed(2)} s, min ${latency.minSec.toFixed(2)} s, max ${latency.maxSec.toFixed(2)} s`,
      );
    }
  }

  const gps = context.gps;
  if (gps) {
    lines.push('');
    lines.push('GPS');
    lines.push(
      `- Trace ${gps.fileName} : distance ${formatNumberFr(gps.track.distanceMeters, 0)} m, durée ${formatClock(gps.track.durationSec)}, arrêts détectés ${result.gpsStops.length}`,
    );
    for (const stop of result.gpsStops.slice(0, 15)) {
      lines.push(
        `  · arrêt ${formatClock(stop.startSec)} → ${formatClock(stop.endSec)} (${formatNumberFr(stop.durationSec, 1)} s) à ${stop.lat.toFixed(5)}, ${stop.lon.toFixed(5)}`,
      );
    }
  }

  if (result.coherenceChecks.length > 0) {
    lines.push('');
    lines.push('VÉRIFICATIONS DE COHÉRENCE');
    for (const check of result.coherenceChecks.slice(0, 30)) {
      lines.push(`- [${check.level === 'ok' ? 'OK' : 'ATTENTION'}] ${check.message}`);
    }
  }

  lines.push('');
  lines.push('SYNTHÈSE DÉTERMINISTE DE RÉFÉRENCE (à approfondir, pas à recopier mot à mot)');
  lines.push(clip(result.narrative, 2500));

  const facts = lines.join('\n').slice(0, 22000);
  const systemPrompt = [
    'Tu es un ingénieur diagnostic automobile et analyste de données spécialisé dans les véhicules électriques (Renault 5 E-Tech et plateformes compatibles OBD/CAN).',
    'Tu analyses une capture OBD EV Data (trames UDS, calculateurs, DID, transcript vocal synchronisé, GPS).',
    'Règles strictes :',
    '- Utilise uniquement les faits fournis ci-dessous ; n’invente jamais de valeur, de DID, d’événement ni d’horaire.',
    '- Cite les horodatages exacts (mm:ss.mmm) pour chaque affirmation importante.',
    '- Distingue clairement les faits observés, les interprétations probables et les hypothèses à vérifier.',
    '- Explique les relations causales probables entre les annonces du conducteur, les changements OBD, les variations analogiques, le régime/la vitesse et les arrêts GPS.',
    '- Signale les incohérences, les associations ambiguës, les annonces sans effet, les changements non annoncés et les limites de l’analyse.',
    '- Réponds en français, en texte clair structuré avec les rubriques suivantes :',
    '1. Résumé exécutif',
    '2. Chronologie causale détaillée',
    '3. Relations entre paramètres et impacts analogiques',
    '4. Anomalies et points à vérifier',
    '5. Conclusion technique et limites',
    '- Sois précis, technique et concis (700 mots maximum).',
  ].join('\n');

  return [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: facts },
  ];
}

export const AI_SECTION_MARKER = '— Analyse IA locale —';

/** Insère ou remplace la section IA dans le rapport d'interprétation. */
export function mergeAiInterpretation(baseReport: string, aiText: string): string {
  const cleanedAi = aiText.trim();
  const markerIndex = baseReport.indexOf(AI_SECTION_MARKER);
  const baseWithoutAi =
    markerIndex >= 0
      ? baseReport.slice(0, markerIndex).replace(/\n+$/, '')
      : baseReport.replace(/\n+$/, '');
  const lines = baseWithoutAi.split('\n');
  const title = lines.shift() ?? '';
  const rest = lines.join('\n').replace(/^\n+/, '');
  const section = `${AI_SECTION_MARKER}\n${cleanedAi}`;
  return `${title}\n\n${section}\n\n${rest}\n`;
}

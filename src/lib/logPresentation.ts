import { decimalToHex } from './format';
import { parseHexData } from './parseSeries';
import { formatClock } from './time';
import type { LogRow } from './types';

export function formatRelative(relSec: number): string {
  return relSec < 0 ? `-${formatClock(-relSec)}` : formatClock(relSec);
}

export const EMPTY_FILTER = '__empty__';
export const FORMULA_KEY_PREFIX = 'ev-data-viewer.formula.v1.';
export const UNIT_KEY_PREFIX = 'ev-data-viewer.unit.v1.';
export type LogFilterKey =
  | 'event'
  | 'ecuAddress'
  | 'ecuName'
  | 'did'
  | 'parameterName'
  | 'hex'
  | 'decimal'
  | 'computed'
  | 'unit'
  | 'nrc'
  | 'duration'
  | 'sentFrame'
  | 'receivedFrame'
  | 'message';
export const LOG_FILTER_TITLES: Record<LogFilterKey, string> = {
  event: 'Événement',
  ecuAddress: 'ECU (0x)',
  ecuName: 'Nom ECU',
  did: 'DID (0x)',
  parameterName: 'Nom DID',
  hex: 'Data brute (0x)',
  decimal: 'Data brute (0d)',
  computed: 'Data calculé',
  unit: 'Unité',
  nrc: 'NRC',
  duration: 'Durée',
  sentFrame: 'Trame envoyée (0x)',
  receivedFrame: 'Trame reçue (0x)',
  message: 'Message',
};
export const LOG_FILTER_KEYS = Object.keys(LOG_FILTER_TITLES) as LogFilterKey[];


export function dataDisplay(rawData: string): { hex: string; decimal: string } {
  const { decimal } = parseHexData(rawData);
  return {
    hex: decimal === '' ? '' : decimalToHex(decimal),
    decimal,
  };
}

const EVENT_LABELS: Record<string, string> = {
  connexion: 'Connexion',
  requete_uds22: 'Requête UDS 0x22',
  erreur: 'Erreur',
  lecture_continue: 'Lecture continue',
};

export function isPositiveResponse(row: LogRow): boolean {
  const frame = row.receivedFrame.trim();
  return (
    row.nrc === '' &&
    frame !== '' &&
    !/^NO DATA$/i.test(frame) &&
    !/^7F/i.test(frame)
  );
}

export function eventLabel(event: string): string {
  return EVENT_LABELS[event] ?? (event || '—');
}

export function eventTone(event: string): string {
  if (event === 'erreur') return 'error';
  if (event === 'connexion') return 'neutral';
  return 'info';
}


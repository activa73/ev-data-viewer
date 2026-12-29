import { describe, expect, it } from 'vitest';
import singleCsv from './fixtures/single.csv?raw';
import { detectCsvKind, dragHasFiles, isAudioFileName } from '../src/lib/detect';
import { parseLogCsv } from '../src/lib/parseLog';

describe('parseLogCsv — fixture réelle EV Data', () => {
  const data = parseLogCsv(singleCsv, '20261229-174956_OBDCapture.csv');

  it('lit les 3 entrées de la capture simple', () => {
    expect(data.rows).toHaveLength(3);
    expect(data.ignoredRows).toBe(0);
    expect(data.warnings).toEqual([]);
  });

  it('gère la ligne de connexion aux champs vides', () => {
    const first = data.rows[0];
    expect(first.event).toBe('connexion');
    expect(first.result).toBe('connecte');
    expect(first.ecuAddress).toBe('');
    expect(first.did).toBe('');
    expect(first.durationMs).toBeNull();
    expect(first.message).toBe('Dongle OBD connecté');
    expect(first.timestampMs).toBe(Date.UTC(2026, 11, 29, 16, 49, 20, 214));
  });

  it('lit les requêtes UDS 0x22 avec durée et trames', () => {
    const second = data.rows[1];
    expect(second.event).toBe('requete_uds22');
    expect(second.ecuAddress).toBe('0xDA');
    expect(second.ecuName).toBe('EVC-HCM-VCM');
    expect(second.did).toBe('02D2');
    expect(second.request).toBe('22 02D2');
    expect(second.result).toBe('reponse_positive');
    expect(second.durationMs).toBe(230);
    expect(second.sentFrame).toBe('22 02D2');
    expect(second.receivedFrame).toBe('62 02 D2 00');
    expect(second.timestampMs).toBe(Date.UTC(2026, 11, 29, 16, 49, 45, 160));
    expect(data.rows[2].durationMs).toBe(593);
  });
});

describe('parseLogCsv — cas synthétiques', () => {
  it('ignore les lignes invalides et accepte les colonnes manquantes', () => {
    const csv =
      'horodatage;evenement;resultat\n' +
      'bad;requete_uds22;reponse_positive\n' +
      '2026-01-01T00:00:00Z;requete_uds22;timeout\n';
    const data = parseLogCsv(csv);
    expect(data.rows).toHaveLength(1);
    expect(data.rows[0].result).toBe('timeout');
    expect(data.rows[0].durationMs).toBeNull();
    expect(data.ignoredRows).toBe(1);
    expect(data.warnings[0]).toContain('ligne 2');
  });

  it('rejette les en-têtes invalides', () => {
    expect(() => parseLogCsv('a;b\n1;2')).toThrow('journal invalide');
  });
});

describe('détection de format', () => {
  it('distingue série, journal et inconnu par l’en-tête', () => {
    expect(detectCsvKind(singleCsv)).toBe('log');
    expect(detectCsvKind('\uFEFFhorodatage;ecu;did;nom_parametre;valeur_brute;trame_brute\n')).toBe(
      'series',
    );
    expect(detectCsvKind('a;b;c\n1;2;3')).toBe('unknown');
  });

  it('reconnaît les fichiers audio par extension ou type MIME', () => {
    expect(isAudioFileName('20261229-175116_OBDCaptureSeries.m4a', '')).toBe(true);
    expect(isAudioFileName('clip', 'audio/mp4')).toBe(true);
    expect(isAudioFileName('20261229-175116_OBDCaptureSeries.csv', 'text/csv')).toBe(false);
    expect(isAudioFileName('photo.jpg', 'image/jpeg')).toBe(false);
  });

  it('détecte un glisser-déposer de fichiers quel que soit le navigateur', () => {
    expect(dragHasFiles(null)).toBe(false);
    expect(dragHasFiles({})).toBe(false);
    expect(dragHasFiles({ types: ['text/plain'] })).toBe(false);
    expect(dragHasFiles({ types: ['Files'] })).toBe(true);
    // Firefox : DOMStringList non itérable + type spécifique
    const mozList = { 0: 'application/x-moz-file', length: 1, contains: () => true };
    expect(dragHasFiles({ types: mozList as unknown as ArrayLike<string> })).toBe(true);
    // FileList/items présents même si types vide
    expect(dragHasFiles({ types: [], files: { length: 1, 0: {} } })).toBe(true);
    expect(dragHasFiles({ types: [], items: [{ kind: 'file' }] })).toBe(true);
    expect(dragHasFiles({ types: [], items: [{ kind: 'string' }] })).toBe(false);
  });
});

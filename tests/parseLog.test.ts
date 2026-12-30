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
    expect(first.ecuAddress).toBe('');
    expect(first.did).toBe('');
    expect(first.data).toBe('');
    expect(first.durationMs).toBeNull();
    expect(first.message).toBe('Dongle OBD connecté');
    expect(first.timestampMs).toBe(Date.UTC(2026, 11, 29, 16, 49, 20, 214));
  });

  it('lit les requêtes UDS 0x22 avec durée, trames et data', () => {
    const second = data.rows[1];
    expect(second.event).toBe('requete_uds22');
    expect(second.ecuAddress).toBe('DA');
    expect(second.ecuName).toBe('EVC-HCM-VCM');
    expect(second.did).toBe('02D2');
    expect(second.parameterName).toBe('Feux de détresse allumés');
    expect(second.data).toBe('00');
    expect(second.durationMs).toBe(230);
    expect(second.sentFrame).toBe('22 02 D2');
    expect(second.receivedFrame).toBe('62 02 D2 00');
    expect(second.timestampMs).toBe(Date.UTC(2026, 11, 29, 16, 49, 45, 160));
    expect(data.rows[2].durationMs).toBe(593);
    expect(data.rows[2].data).toBe('01');
  });
});

describe('parseLogCsv — format unifié EV Data', () => {
  const csv =
    'horodatage;evenement;nom_calculateur;adresse_ecu;did;nom_parametre;nrc;duree_ms;trame_envoyee;trame_recue;message;data\n' +
    '2026-01-01T10:00:00.000Z;connexion;;;;;;; ;;;;\n' +
    '2026-01-01T10:00:01.000Z;requete_uds22;EVC-HCM-VCM;0xDA;01EB;Pédale;;81;22 01EB;62 01 EB 02 CB;;CB\n' +
    '2026-01-01T10:00:02.000Z;requete_uds22;EVC-HCM-VCM;0xDA;01E6;Distance;;417;22 01E6;NO DATA;NO DATA;\n';

  it('lit les colonnes nom_parametre et data', () => {
    const data = parseLogCsv(csv, 'simple-unified.csv');
    expect(data.rows).toHaveLength(3);
    const request = data.rows[1];
    expect(request.event).toBe('requete_uds22');
    expect(request.ecuAddress).toBe('DA');
    expect(request.ecuName).toBe('EVC-HCM-VCM');
    expect(request.did).toBe('01EB');
    expect(request.parameterName).toBe('Pédale');
    expect(request.durationMs).toBe(81);
    expect(request.receivedFrame).toBe('62 01 EB 02 CB');
    expect(request.data).toBe('CB');
    expect(data.rows[2].data).toBe('');
  });

  it('lit le nouveau standard (adresse sans 0x, DID et trame espacés)', () => {
    const newStandard =
      'horodatage;evenement;nom_calculateur;adresse_ecu;did;nom_parametre;nrc;duree_ms;trame_envoyee;trame_recue;message;data\n' +
      '2026-12-30T20:38:21.238+01:00;requete_uds22;EVC-HCM-VCM;DA;02 D2;;;275;22 02 D2;62 02 D2 00;;00\n';
    const result = parseLogCsv(newStandard, '20261230-203828_Simple.csv');
    const row = result.rows[0];
    expect(row.ecuAddress).toBe('DA');
    expect(row.did).toBe('02D2');
    expect(row.sentFrame).toBe('22 02 D2');
    expect(row.receivedFrame).toBe('62 02 D2 00');
  });

  it('détecte le format unifié comme journal sans lecture_continue', () => {
    expect(detectCsvKind(csv)).toBe('log');
    expect(detectCsvKind(singleCsv)).toBe('log');
    expect(
      detectCsvKind(
        'horodatage;evenement;nom_calculateur;adresse_ecu;did;nom_parametre;nrc;duree_ms;trame_envoyee;trame_recue;message;data\n' +
          '2026-01-01T10:00:00.000Z;lecture_continue;EVC;0xDA;01EB;Pédale;;;22 01EB;62 01 EB 02 CB;;CB\n',
      ),
    ).toBe('series');
  });
});

describe('parseLogCsv — cas synthétiques', () => {
  it('ignore les lignes invalides et accepte les colonnes manquantes', () => {
    const csv =
      'horodatage;evenement;data\n' +
      'bad;requete_uds22;00\n' +
      '2026-01-01T00:00:00Z;requete_uds22;CB\n';
    const data = parseLogCsv(csv);
    expect(data.rows).toHaveLength(1);
    expect(data.rows[0].data).toBe('CB');
    expect(data.rows[0].durationMs).toBeNull();
    expect(data.ignoredRows).toBe(1);
    expect(data.warnings[0]).toContain('ligne 2');
  });

  it('rejette les en-têtes invalides et l’ancien format', () => {
    expect(() => parseLogCsv('a;b\n1;2')).toThrow('journal invalide');
    expect(() =>
      parseLogCsv(
        'horodatage;evenement;adresse_ecu;nom_calculateur;did;requete;resultat;nrc;duree_ms;trame_envoyee;trame_recue;message\n',
      ),
    ).toThrow('data');
  });
});

describe('détection de format', () => {
  it('distingue série, journal et inconnu par l’en-tête', () => {
    expect(detectCsvKind(singleCsv)).toBe('log');
    expect(
      detectCsvKind(
        '\uFEFFhorodatage;evenement;nom_calculateur;adresse_ecu;did;nom_parametre;nrc;duree_ms;trame_envoyee;trame_recue;message;data\n' +
          '2026-01-01T10:00:00.000Z;lecture_continue;EVC;0xDA;01EB;Pédale;;;22 01EB;62 01 EB 02 CB;;CB\n',
      ),
    ).toBe('series');
    expect(detectCsvKind('a;b;c\n1;2;3')).toBe('unknown');
    expect(detectCsvKind('\uFEFFhorodatage;ecu;did;nom_parametre;valeur_brute;trame_brute\n')).toBe(
      'unknown',
    );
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

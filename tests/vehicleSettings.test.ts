import { describe, expect, it } from 'vitest';
import { parseEcus, sanitizeEcuContent } from '../src/lib/vehicleSettings';

const SAMPLE = [
  'ECU address/CAN Id: DA',
  '== VIN == : ',
  'VYSP0100X77460529',
  '== Nom de l\'UCE == : ',
  'CM -PowertrainCtrl ',
  '--------------------',
  'VIN: VYSP0100X77460529',
  'Supplier code: CAS',
  'ECU Idents: 5659535030313030583737343630353239',
  'ECU Idents: 434F4E54494E454E5441',
].join('\n');

describe('sanitizeEcuContent', () => {
  it('retire les lignes et blocs VIN, ainsi que les ECU Idents hexadécimaux du VIN', () => {
    const cleaned = sanitizeEcuContent(SAMPLE);
    expect(cleaned).not.toContain('VYSP0100X77460529');
    expect(cleaned).not.toContain('5659535030313030583737343630353239');
    expect(cleaned).not.toMatch(/VIN/i);
    expect(cleaned).toContain('ECU address/CAN Id: DA');
    expect(cleaned).toContain('CM -PowertrainCtrl');
    expect(cleaned).toContain('Supplier code: CAS');
    expect(cleaned).toContain('ECU Idents: 434F4E54494E454E5441');
  });
});

describe('parseEcus', () => {
  it('produit une ligne par calculateur pour les deux formats de l’extrait OBD Scanner', () => {
    const sample = [
      "OBD-II",
      "Protocole de l'UCE 7) ISO 15765-4 CAN (29 bit ID, 500 kbaud)",
      'ECU address/CAN Id: DA',
      '== VIN == : ',
      'VYSP0100X77460529',
      "== Nom de l'UCE == : ",
      'CM -PowertrainCtrl',
      "== Numéros de vérification d'étalonnage == : ",
      'CFB94A54',
      "== Identifiant d'étalonnage == : ",
      '37D32290R',
      'ECU address/CAN Id: DB',
      "== Nom de l'UCE == : ",
      'ECM-B+EnergyCtrl',
      "== Identifiant d'étalonnage == : ",
      '93867470R',
      '--------------------',
      'Superviseur-DCDC  (29 bit)',
      'Supplier code: EVTECH',
      'Soft version: D200',
      'Manufacturer spare part number: 296057270R',
      'VIN: VYSP0100X77460529',
      '--------------------',
      'BCM (11 bit)',
      'Manufacturer spare part number: 284B22001R',
      'System supplier identifier: AUMOVIO',
      'System supplier ECU software version: 11B8',
      'ECU Idents: 01',
      'ECU Idents: 5659535030313030583737343630353239',
    ].join('\n');
    const ecus = parseEcus(sample);
    expect(ecus).toEqual([
      {
        name: 'CM -PowertrainCtrl',
        address: 'DA',
        bus: '29 bit',
        supplier: '',
        softwareVersion: '37D32290R',
        partNumber: 'CFB94A54',
      },
      {
        name: 'ECM-B+EnergyCtrl',
        address: 'DB',
        bus: '29 bit',
        supplier: '',
        softwareVersion: '93867470R',
        partNumber: '',
      },
      {
        name: 'Superviseur-DCDC',
        address: '',
        bus: '29 bit',
        supplier: 'EVTECH',
        softwareVersion: 'D200',
        partNumber: '296057270R',
      },
      {
        name: 'BCM',
        address: '01',
        bus: '11 bit',
        supplier: 'AUMOVIO',
        softwareVersion: '11B8',
        partNumber: '284B22001R',
      },
    ]);
  });
});

describe('export des calculateurs', () => {
  it('sérialise un format réimportable par parseEcus en conservant les champs', async () => {
    const { serializeEcus, ecuExportFileName } = await import('../src/lib/ecuExport');
    const entries = [
      {
        name: 'CM - PowertrainCtrl',
        address: 'DA',
        bus: '29 bit',
        supplier: 'CAS',
        softwareVersion: '12345',
        partNumber: '9876543210',
      },
      {
        name: 'BCM - Body',
        address: 'BB',
        bus: '',
        supplier: 'VDO',
        softwareVersion: '67890',
        partNumber: '1122334455',
      },
    ];
    const exported = serializeEcus(entries);
    const parsed = parseEcus(exported);
    expect(parsed).toEqual(entries);
    expect(ecuExportFileName('Calculateurs.txt')).toBe('Calculateurs_modifie.txt');
    expect(ecuExportFileName('')).toBe('Calculateurs_modifie.txt');
  });
});

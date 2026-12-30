import { describe, expect, it } from 'vitest';
import { sanitizeEcuContent } from '../src/lib/vehicleSettings';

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

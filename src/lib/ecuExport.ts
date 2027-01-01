import type { EcuEntry } from './vehicleSettings';

/**
 * Sérialise les calculateurs dans le format texte lisible par parseEcus()
 * (blocs titrés + champs clé: valeur), afin de pouvoir réimporter le fichier
 * exporté via le bouton « Changer ».
 */
export function serializeEcus(entries: EcuEntry[]): string {
  return entries
    .map((entry) => {
      const name = entry.name.trim() || `ECU ${entry.address.trim()}`;
      return [
        `${name} (29 bit)`,
        `ECU address/CAN Id: ${entry.address.trim()}`,
        `Bus: ${entry.bus.trim()}`,
        `Supplier code: ${entry.supplier.trim()}`,
        `Soft version: ${entry.softwareVersion.trim()}`,
        `Manufacturer spare part number: ${entry.partNumber.trim()}`,
        '--------------------',
      ].join('\n');
    })
    .join('\n');
}

export function ecuExportFileName(fileName: string): string {
  const base = fileName.trim().replace(/\.txt$/i, '') || 'Calculateurs';
  return `${base}_modifie.txt`;
}

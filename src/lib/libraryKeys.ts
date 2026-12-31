/**
 * Vérifie qu'une clé de bibliothèque (formule, unité, courbe) identifie bien un
 * couple ECU-DID, par exemple `DA-02D2`. Les anciennes clés limitées au DID
 * (ex. `02D2`) ne sont plus utilisées et sont ignorées/purgées.
 */
export function isEcuDidKey(key: string): boolean {
  const parts = key.split('-');
  if (parts.length !== 2) return false;
  const [ecu, did] = parts;
  return ecu.trim() !== '' && did.trim() !== '';
}

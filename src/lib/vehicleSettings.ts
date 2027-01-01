export interface EcuEntry {
  name: string;
  address: string;
  bus: string;
  supplier: string;
  softwareVersion: string;
  partNumber: string;
}

export interface VehicleSettings {
  year: string;
  model: string;
  trim: string;
  version: string;
  battery: string;
  country: string;
  dongle: string;
  ecuFileName: string;
  ecuFileContent: string;
}

export const ECUS_FILE_ACCEPT = '.txt,text/plain';

export const VEHICLE_MODELS = ['Renault 5 E-Tech'] as const;
export const VEHICLE_TRIMS = [
  'Five',
  'Evolution',
  'Techno',
  'Iconic Cinq',
  'Roland-Garros',
] as const;
export const VEHICLE_VERSIONS = ['26', '26b'] as const;
export const VEHICLE_BATTERIES = ['36.5 kWh', '40 kWh', '52 kWh'] as const;
export const VEHICLE_COUNTRIES = [
  'France',
  'Belgique',
  'Luxembourg',
  'Suisse',
  'Monaco',
  'Allemagne',
  'Espagne',
  'Italie',
  'Portugal',
  'Pays-Bas',
  'Royaume-Uni',
  'Irlande',
  'Autriche',
  'Pologne',
  'République tchèque',
  'Slovaquie',
  'Hongrie',
  'Slovénie',
  'Croatie',
  'Roumanie',
  'Bulgarie',
  'Grèce',
  'Suède',
  'Norvège',
  'Danemark',
  'Finlande',
  'Estonie',
  'Lettonie',
  'Lituanie',
  'Maroc',
  'Algérie',
  'Tunisie',
  'Canada',
  'Autre',
] as const;

export const DEFAULT_VEHICLE_SETTINGS: VehicleSettings = {
  year: '',
  model: '',
  trim: '',
  version: '',
  battery: '',
  country: '',
  dongle: '',
  ecuFileName: '',
  ecuFileContent: '',
};

const VEHICLE_SETTINGS_KEY = 'ev-data-viewer.vehicle-settings';
const VIN_PATTERN = /^[A-HJ-NPR-Z0-9]{17}$/i;

function decodeHex(hex: string): string {
  const pairs = hex.match(/../g);
  if (!pairs) return '';
  try {
    return pairs.map((pair) => String.fromCharCode(parseInt(pair, 16))).join('');
  } catch {
    return '';
  }
}

/**
 * Retire toutes les informations VIN d'un extrait de calculateurs OBD Scanner :
 * lignes `VIN:`, blocs `== VIN ==` (valeur sur la ligne suivante) et lignes
 * `ECU Idents` hexadécimales qui contiennent le VIN.
 */
export function sanitizeEcuContent(content: string): string {
  const lines = content.replace(/^\uFEFF/, '').split(/\r?\n|\r/);
  const vins = new Set<string>();
  const addVin = (value: string) => {
    const trimmed = value.trim();
    if (VIN_PATTERN.test(trimmed)) vins.add(trimmed.toUpperCase());
  };
  for (let index = 0; index < lines.length; index++) {
    const trimmed = lines[index].trim();
    const vinBlock = /^=+\s*VIN\s*=+\s*:?\s*$/i.test(trimmed);
    const vinLine = /^VIN\s*:/i.exec(trimmed);
    if (vinBlock) {
      for (let next = index + 1; next < lines.length; next++) {
        const value = lines[next].trim();
        if (!value) continue;
        addVin(value);
        break;
      }
    } else if (vinLine) {
      addVin(trimmed.slice(vinLine[0].length));
    }
  }
  const out: string[] = [];
  let skipNext = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (skipNext) {
      if (trimmed) skipNext = false;
      continue;
    }
    if (/^=+\s*VIN\s*=+\s*:?\s*$/i.test(trimmed)) {
      skipNext = true;
      continue;
    }
    if (/^VIN\b/i.test(trimmed)) continue;
    const ecuIdent = /^ECU Idents:\s*([0-9A-Fa-f]+)\s*$/i.exec(trimmed);
    if (ecuIdent) {
      const decoded = decodeHex(ecuIdent[1]).toUpperCase();
      if ([...vins].some((vin) => decoded.includes(vin))) continue;
    }
    if (VIN_PATTERN.test(trimmed)) continue;
    let cleaned = line;
    for (const vin of vins) {
      cleaned = cleaned.replace(new RegExp(vin, 'gi'), '');
    }
    cleaned = cleaned.replace(/\u0000/g, ' ');
    if (trimmed && !cleaned.trim()) continue;
    out.push(cleaned.replace(/[ \t]+$/g, ''));
  }
  return out
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function cleanEcuValue(value: string): string {
  return value.replace(/\u0000/g, '').replace(/\s+/g, ' ').trim();
}

/**
 * Extrait une ligne par calculateur de l'extrait OBD Scanner :
 * - blocs `ECU address/CAN Id:` avec libellés `== ... ==` ;
 * - blocs séparés par `--------------------` titrés `Nom (29 bit)` / `Nom (11 bit)`.
 */
export function parseEcus(content: string): EcuEntry[] {
  const sanitized = sanitizeEcuContent(content).replace(/\u0000/g, '');
  const lines = sanitized.split(/\r?\n|\r/);
  const blocks: string[][] = [];
  let current: string[] = [];
  for (const line of lines) {
    if (line.trim() === '--------------------') {
      if (current.some((entry) => entry.trim())) blocks.push(current);
      current = [];
    } else {
      current.push(line);
    }
  }
  if (current.some((entry) => entry.trim())) blocks.push(current);

  const ecus: EcuEntry[] = [];
  for (const block of blocks) {
    const hasAddressLine = block.some((line) => /^ECU address\/CAN Id:/i.test(line.trim()));
    const hasLabelLine = block.some((line) => /^==\s*.+?\s*==\s*:/.test(line.trim()));
    if (hasAddressLine && hasLabelLine) {
      const protocol = block.map((line) => line.trim()).find((line) => /bit/i.test(line) && /CAN|ISO/i.test(line));
      const busMatch = protocol ? /\((29|11)\s*bit/i.exec(protocol) : null;
      const bus = busMatch ? `${busMatch[1]} bit` : '';
      const subBlocks: string[][] = [];
      let sub: string[] | null = null;
      for (const line of block) {
        if (/^ECU address\/CAN Id:/i.test(line.trim())) {
          if (sub && sub.length > 0) subBlocks.push(sub);
          sub = [line];
        } else if (sub) {
          sub.push(line);
        }
      }
      if (sub && sub.length > 0) subBlocks.push(sub);
      for (const subBlock of subBlocks) {
        const address = cleanEcuValue(
          subBlock[0].replace(/^ECU address\/CAN Id:\s*/i, ''),
        );
        let name = '';
        let softwareVersion = '';
        let partNumber = '';
        for (let index = 0; index < subBlock.length; index++) {
          const match = /^==\s*(.*?)\s*==\s*:\s*(.*)$/.exec(subBlock[index].trim());
          if (!match) continue;
          const label = match[1].toLowerCase();
          let value = match[2].trim();
          if (!value) {
            for (let next = index + 1; next < subBlock.length; next++) {
              const candidate = subBlock[next].trim();
              if (!candidate) continue;
              if (/^==.*==/.test(candidate) || /^ECU address\/CAN Id:/i.test(candidate)) break;
              value = candidate;
              break;
            }
          }
          const cleaned = cleanEcuValue(value);
          if (label.includes("nom de l'uce")) name = cleaned;
          else if (label.includes('identifiant') && label.includes('étalonnage')) softwareVersion = cleaned;
          else if (label.includes('vérification') && label.includes('étalonnage')) partNumber = cleaned;
        }
        ecus.push({
          name: name || `ECU ${address}`,
          address,
          bus,
          supplier: '',
          softwareVersion,
          partNumber,
        });
      }
      continue;
    }

    const firstIndex = block.findIndex((line) => line.trim() !== '');
    if (firstIndex < 0) continue;
    const title = cleanEcuValue(block[firstIndex]);
    const titleMatch = /^(.*?)\s*\((29|11)\s*bit\)\s*$/i.exec(title);
    if (!titleMatch) continue;
    const fields = new Map<string, string>();
    for (let index = firstIndex + 1; index < block.length; index++) {
      const trimmed = block[index].trim();
      const colon = trimmed.indexOf(':');
      if (colon <= 0) continue;
      const key = trimmed.slice(0, colon).trim().toLowerCase();
      const value = cleanEcuValue(trimmed.slice(colon + 1));
      if (key === 'ecu idents') {
        if (!fields.has('ecu idents') && /^[0-9a-f]{2}$/i.test(value)) fields.set('ecu idents', value);
      } else if (!fields.has(key)) {
        fields.set(key, value);
      }
    }
    const address = fields.get('ecu address/can id') ?? fields.get('ecu idents') ?? '';
    const supplier =
      fields.get('supplier code') ??
      fields.get('system supplier identifier') ??
      '';
    const softwareVersion =
      fields.get('soft version') ??
      fields.get('system supplier ecu software version') ??
      '';
    const partNumber = fields.get('manufacturer spare part number') ?? '';
    const bus = fields.has('bus') ? (fields.get('bus') ?? '') : `${titleMatch[2]} bit`;
    ecus.push({
      name: cleanEcuValue(titleMatch[1]),
      address,
      bus,
      supplier,
      softwareVersion,
      partNumber,
    });
  }
  return ecus;
}

export function loadVehicleSettings(): VehicleSettings {
  try {
    const raw = localStorage.getItem(VEHICLE_SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_VEHICLE_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<VehicleSettings> | null;
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_VEHICLE_SETTINGS };
    const result = { ...DEFAULT_VEHICLE_SETTINGS };
    for (const key of Object.keys(DEFAULT_VEHICLE_SETTINGS) as Array<keyof VehicleSettings>) {
      if (typeof parsed[key] === 'string') result[key] = parsed[key] as string;
    }
    result.year = /^\d{4}$/.test(result.year.trim()) ? result.year.trim() : '';
    result.ecuFileContent = sanitizeEcuContent(result.ecuFileContent);
    return result;
  } catch {
    return { ...DEFAULT_VEHICLE_SETTINGS };
  }
}

export function saveVehicleSettings(settings: VehicleSettings): void {
  try {
    const yearDigits = settings.year.replace(/\D/g, '').slice(0, 4);
    const sanitized = {
      ...settings,
      year: yearDigits.length === 4 ? yearDigits : '',
      ecuFileContent: sanitizeEcuContent(settings.ecuFileContent),
    };
    localStorage.setItem(VEHICLE_SETTINGS_KEY, JSON.stringify(sanitized));
  } catch {
    // stockage indisponible ou quota dépassé
  }
}

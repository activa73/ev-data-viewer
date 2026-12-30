export interface VehicleSettings {
  year: string;
  model: string;
  trim: string;
  battery: string;
  country: string;
  dongle: string;
  ecuFileName: string;
  ecuFileContent: string;
}

export const ECUS_FILE_ACCEPT = '.txt,text/plain';

export const DEFAULT_VEHICLE_SETTINGS: VehicleSettings = {
  year: '',
  model: '',
  trim: '',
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
    if (trimmed && !cleaned.trim()) continue;
    out.push(cleaned.replace(/[ \t]+$/g, ''));
  }
  return out
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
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
    result.ecuFileContent = sanitizeEcuContent(result.ecuFileContent);
    return result;
  } catch {
    return { ...DEFAULT_VEHICLE_SETTINGS };
  }
}

export function saveVehicleSettings(settings: VehicleSettings): void {
  try {
    const sanitized = {
      ...settings,
      ecuFileContent: sanitizeEcuContent(settings.ecuFileContent),
    };
    localStorage.setItem(VEHICLE_SETTINGS_KEY, JSON.stringify(sanitized));
  } catch {
    // stockage indisponible ou quota dépassé
  }
}

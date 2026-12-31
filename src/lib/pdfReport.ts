import {
  PDFDocument,
  StandardFonts,
  rgb,
  type PDFFont,
  type PDFPage,
  type RGB,
} from 'pdf-lib';
import { groupVisibleCurvesByUnit } from './chartGroups';
import { formatNumber } from './format';
import { evaluateFormula } from './formula';
import type { InterpretationResult } from './interpretation';
import { formatClock, formatTimestampLocal } from './time';
import type { ParameterSeries, SeriesData } from './types';
import type { EcuEntry, VehicleSettings } from './vehicleSettings';

export interface PdfTranscriptEntry {
  time: string;
  text: string;
}

export interface PdfAudioInfo {
  name: string;
  durationSec: number;
  peaks: Float32Array | null;
}

export interface PdfReportInput {
  series: SeriesData;
  interpretation: InterpretationResult;
  interpretationText: string;
  transcript: PdfTranscriptEntry[];
  vehicle: VehicleSettings;
  ecus: EcuEntry[];
  formulas: Record<string, string>;
  units: Record<string, string>;
  rawKeys: Set<string>;
  calcKeys: Set<string>;
  audio: PdfAudioInfo | null;
  generatedAt?: Date;
}

const PAGE_PORTRAIT: [number, number] = [595.28, 841.89];
const PAGE_LANDSCAPE: [number, number] = [841.89, 595.28];
const MARGIN = 42;
const BOTTOM_LIMIT = 42;

const PALETTE = [
  '#4ea1ff',
  '#ffb454',
  '#5dd39e',
  '#ff6b81',
  '#b58cff',
  '#f4d35e',
  '#4dd0e1',
  '#ff8a65',
  '#9ccc65',
  '#f06292',
  '#90a4ae',
  '#ffd54f',
];

function parameterColor(index: number): string {
  return PALETTE[((index % PALETTE.length) + PALETTE.length) % PALETTE.length];
}

function hexToRgb(hex: string): RGB {
  const cleaned = hex.replace('#', '');
  const full =
    cleaned.length === 3
      ? cleaned
          .split('')
          .map((char) => char + char)
          .join('')
      : cleaned;
  const value = Number.parseInt(full, 16);
  if (!Number.isFinite(value)) return rgb(0.3, 0.63, 1);
  return rgb(((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255);
}

function sanitizePdfText(value: string): string {
  return (value ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, '  ')
    .replace(/\u00A0/g, ' ')
    .replace(/→/g, '->')
    .replace(/↔/g, '<->')
    .replace(/≤/g, '<=')
    .replace(/≥/g, '>=')
    .replace(/…/g, '...')
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/[•·]/g, '-')
    .replace(/[œ]/g, 'oe')
    .replace(/[Œ]/g, 'OE')
    .replace(/€/g, 'EUR')
    .replace(/[^\n\x20-\x7E\xA0-\xFF]/g, '?');
}

function normalizeEcuAddress(value: string): string {
  return value.trim().replace(/^0x/i, '').toUpperCase();
}

function formatEcuDetails(ecu: EcuEntry | undefined): string {
  if (!ecu) return 'Informations calculateur indisponibles';
  const details: string[] = [];
  if (ecu.bus) details.push(ecu.bus);
  if (ecu.supplier) details.push(`fournisseur ${ecu.supplier}`);
  if (ecu.softwareVersion) details.push(`version logicielle ${ecu.softwareVersion}`);
  if (ecu.partNumber) details.push(`réf. pièce / étalonnage ${ecu.partNumber}`);
  return details.length > 0 ? details.join(' · ') : ecu.name;
}

class PdfWriter {
  private readonly pdf: PDFDocument;
  private readonly font: PDFFont;
  private readonly bold: PDFFont;
  private page: PDFPage;
  private pageHeight = PAGE_PORTRAIT[1];
  private y = PAGE_PORTRAIT[1] - MARGIN;
  private readonly contentWidth = PAGE_PORTRAIT[0] - MARGIN * 2;

  constructor(pdf: PDFDocument, font: PDFFont, bold: PDFFont) {
    this.pdf = pdf;
    this.font = font;
    this.bold = bold;
    this.page = pdf.addPage(PAGE_PORTRAIT);
  }

  get pages(): PDFPage[] {
    return this.pdf.getPages();
  }

  addPage(): void {
    this.page = this.pdf.addPage(PAGE_PORTRAIT);
    this.pageHeight = PAGE_PORTRAIT[1];
    this.y = this.pageHeight - MARGIN;
  }

  ensure(space: number): void {
    if (this.y - space < BOTTOM_LIMIT) this.addPage();
  }

  private wrap(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
    const lines: string[] = [];
    for (const rawLine of sanitizePdfText(text).split('\n')) {
      const line = rawLine.replace(/\s+$/g, '');
      if (!line.trim()) {
        lines.push('');
        continue;
      }
      const words = line.trim().split(/\s+/);
      let current = '';
      for (const word of words) {
        const candidate = current ? `${current} ${word}` : word;
        if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
          current = candidate;
          continue;
        }
        if (current) lines.push(current);
        if (font.widthOfTextAtSize(word, size) <= maxWidth) {
          current = word;
          continue;
        }
        let chunk = '';
        for (const char of word) {
          const test = chunk + char;
          if (chunk && font.widthOfTextAtSize(test, size) > maxWidth) {
            lines.push(chunk);
            chunk = char;
          } else {
            chunk = test;
          }
        }
        current = chunk;
      }
      if (current) lines.push(current);
    }
    return lines;
  }

  title(text: string, subtitle?: string): void {
    this.ensure(52);
    this.page.drawText(sanitizePdfText(text), {
      x: MARGIN,
      y: this.y - 18,
      size: 18,
      font: this.bold,
      color: rgb(0.08, 0.12, 0.2),
    });
    this.y -= 26;
    if (subtitle) {
      this.page.drawText(sanitizePdfText(subtitle), {
        x: MARGIN,
        y: this.y - 10,
        size: 10,
        font: this.font,
        color: rgb(0.35, 0.4, 0.48),
      });
      this.y -= 16;
    }
    this.page.drawLine({
      start: { x: MARGIN, y: this.y },
      end: { x: MARGIN + this.contentWidth, y: this.y },
      thickness: 1,
      color: rgb(0.75, 0.8, 0.86),
    });
    this.y -= 14;
  }

  sectionTitle(text: string): void {
    this.ensure(26);
    this.y -= 6;
    this.page.drawText(sanitizePdfText(text), {
      x: MARGIN,
      y: this.y - 12,
      size: 12.5,
      font: this.bold,
      color: rgb(0.1, 0.35, 0.65),
    });
    this.y -= 20;
  }

  paragraph(
    text: string,
    options: {
      size?: number;
      font?: PDFFont;
      lineHeight?: number;
      gapAfter?: number;
      color?: RGB;
      maxWidth?: number;
      x?: number;
    } = {},
  ): void {
    const size = options.size ?? 10;
    const font = options.font ?? this.font;
    const lineHeight = options.lineHeight ?? 1.35;
    const gapAfter = options.gapAfter ?? 4;
    const color = options.color ?? rgb(0.1, 0.13, 0.18);
    const x = options.x ?? MARGIN;
    const maxWidth = options.maxWidth ?? this.contentWidth;
    const lineStep = size * lineHeight;
    const lines = this.wrap(text, font, size, maxWidth);
    for (const line of lines) {
      if (!line) {
        this.y -= lineStep * 0.6;
        continue;
      }
      this.ensure(lineStep + 2);
      this.page.drawText(line, { x, y: this.y - size, size, font, color });
      this.y -= lineStep;
    }
    this.y -= gapAfter;
  }

  bullets(items: string[], options: { size?: number; gapAfter?: number } = {}): void {
    const size = options.size ?? 9.5;
    for (const item of items) {
      this.paragraph(`- ${item}`, {
        size,
        lineHeight: 1.32,
        gapAfter: options.gapAfter ?? 1.5,
      });
    }
    this.y -= 3;
  }

  table(
    headers: string[],
    rows: string[][],
    weights: number[],
    options: { size?: number } = {},
  ): void {
    const size = options.size ?? 8;
    const headerSize = size;
    const pad = 4;
    const lineStep = size * 1.28;
    const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
    const colWidths = weights.map((weight) => (weight / totalWeight) * this.contentWidth);
    const drawHeader = () => {
      const headerHeight = headerSize + pad * 2;
      this.ensure(headerHeight + lineStep + pad * 2);
      this.page.drawRectangle({
        x: MARGIN,
        y: this.y - headerHeight,
        width: this.contentWidth,
        height: headerHeight,
        color: rgb(0.93, 0.95, 0.98),
      });
      let x = MARGIN;
      headers.forEach((header, index) => {
        const lines = this.wrap(header, this.bold, headerSize, colWidths[index] - pad * 2);
        const line = lines[0] ?? '';
        this.page.drawText(line, {
          x: x + pad,
          y: this.y - pad - headerSize + 1,
          size: headerSize,
          font: this.bold,
          color: rgb(0.25, 0.3, 0.38),
        });
        x += colWidths[index];
      });
      this.page.drawLine({
        start: { x: MARGIN, y: this.y - headerHeight },
        end: { x: MARGIN + this.contentWidth, y: this.y - headerHeight },
        thickness: 0.7,
        color: rgb(0.72, 0.77, 0.84),
      });
      this.y -= headerHeight;
    };
    drawHeader();
    for (const row of rows) {
      const wrappedCells = row.map((cell, index) =>
        this.wrap(cell, this.font, size, colWidths[index] - pad * 2),
      );
      const maxLines = Math.max(1, ...wrappedCells.map((lines) => lines.length));
      const rowHeight = maxLines * lineStep + pad * 2;
      if (this.y - rowHeight < BOTTOM_LIMIT) {
        this.addPage();
        drawHeader();
      }
      let x = MARGIN;
      wrappedCells.forEach((lines, index) => {
        lines.forEach((line, lineIndex) => {
          if (!line) return;
          this.page.drawText(line, {
            x: x + pad,
            y: this.y - pad - size - lineIndex * lineStep + 1,
            size,
            font: this.font,
            color: rgb(0.1, 0.13, 0.18),
          });
        });
        x += colWidths[index];
      });
      this.page.drawLine({
        start: { x: MARGIN, y: this.y - rowHeight },
        end: { x: MARGIN + this.contentWidth, y: this.y - rowHeight },
        thickness: 0.4,
        color: rgb(0.85, 0.88, 0.92),
      });
      this.y -= rowHeight;
    }
    this.y -= 8;
  }

  keyValue(entries: Array<[string, string]>): void {
    if (entries.length === 0) return;
    this.table(
      ['Champ', 'Valeur'],
      entries.map(([key, value]) => [key, value || '—']),
      [1.2, 3.6],
      { size: 9 },
    );
  }
}

interface CurveData {
  key: string;
  kind: 'raw' | 'calc';
  label: string;
  color: RGB;
  points: Array<{ x: number; y: number | null }>;
  thickness: number;
}

function buildCurves(input: PdfReportInput): CurveData[] {
  const curves: CurveData[] = [];
  const { series, formulas, rawKeys, calcKeys } = input;
  series.parameters.forEach((parameter, index) => {
    const rows = series.rows.filter((row) => row.parameterKey === parameter.key);
    if (rows.length === 0) return;
    const color = hexToRgb(parameterColor(index));
    const drawCurve = (
      kind: 'raw' | 'calc',
      label: string,
      values: Array<number | null>,
      thickness: number,
    ) => {
      if (!values.some((value) => value != null && Number.isFinite(value))) return;
      curves.push({
        key: parameter.key,
        kind,
        label,
        color,
        thickness,
        points: rows.map((row, rowIndex) => ({
          x: (row.timestampMs - series.startMs) / 1000,
          y: values[rowIndex],
        })),
      });
    };
    if (rawKeys.has(parameter.key)) {
      drawCurve(
        'raw',
        `${parameter.ecu}/${parameter.did} ${parameter.name} (brut)`,
        rows.map((row) => (row.value != null && Number.isFinite(row.value) ? row.value : null)),
        1.1,
      );
    }
    const formula = (formulas[parameter.key] ?? '').trim();
    if (calcKeys.has(parameter.key) && formula) {
      const values = rows.map((row) => {
        if (row.rawValue.trim() === '' || row.value == null) return null;
        const evaluated = evaluateFormula(formula, {
          raw: row.value,
          hex: row.value,
          dataHex: row.dataHex,
        });
        return evaluated.ok && evaluated.value != null && Number.isFinite(evaluated.value)
          ? evaluated.value
          : null;
      });
      drawCurve(
        'calc',
        `${parameter.ecu}/${parameter.did} ${parameter.name} (calc)`,
        values,
        0.9,
      );
    }
  });
  return curves;
}

interface UnitChartGroup {
  label: string;
  curves: CurveData[];
}

/**
 * Regroupe les courbes calculées du rapport par unité, comme les graphiques
 * par unité de l'application (une échelle Y et une page par unité).
 */
function buildUnitChartGroups(
  input: PdfReportInput,
  curves: readonly CurveData[],
): UnitChartGroup[] {
  const calcByKey = new Map<string, CurveData>();
  for (const curve of curves) {
    if (curve.kind === 'calc') calcByKey.set(curve.key, curve);
  }
  if (calcByKey.size === 0) return [];
  const computedByKey = new Map<string, ParameterSeries>();
  for (const curve of calcByKey.values()) {
    const source = input.series.parameters.find((parameter) => parameter.key === curve.key);
    if (!source) continue;
    computedByKey.set(curve.key, { ...source, points: [], hasNumeric: true });
  }
  const groups = groupVisibleCurvesByUnit({
    parameters: input.series.parameters,
    calcKeys: input.calcKeys,
    computedByKey,
    units: new Map(Object.entries(input.units)),
  });
  return groups
    .map((group) => ({
      label: group.label,
      curves: group.parameterKeys
        .map((key) => calcByKey.get(key))
        .filter((curve): curve is CurveData => curve != null),
    }))
    .filter((group) => group.curves.length > 0);
}

function drawChartPage(
  pdf: PDFDocument,
  font: PDFFont,
  bold: PDFFont,
  title: string,
  curves: CurveData[],
  durationSecInput: number,
): void {
  const page = pdf.addPage(PAGE_LANDSCAPE);
  const width = PAGE_LANDSCAPE[0];
  const height = PAGE_LANDSCAPE[1];
  const margin = 42;
  page.drawText(sanitizePdfText(title), {
    x: margin,
    y: height - 32,
    size: 13,
    font: bold,
    color: rgb(0.08, 0.12, 0.2),
  });
  const durationSec = Math.max(durationSecInput, 0.1);
  const legendCurves = curves.slice(0, 16);
  const legendColumns = 2;
  const legendRows = Math.ceil(legendCurves.length / legendColumns);
  const legendRowHeight = 12;
  const legendTop = height - 50;
  legendCurves.forEach((curve, index) => {
    const column = Math.floor(index / legendRows);
    const row = index % legendRows;
    const x = margin + column * ((width - margin * 2) / legendColumns);
    const y = legendTop - row * legendRowHeight;
    page.drawLine({
      start: { x, y: y + 3 },
      end: { x: x + 14, y: y + 3 },
      thickness: curve.thickness,
      color: curve.color,
    });
    const label = curve.label.length > 58 ? `${curve.label.slice(0, 55)}...` : curve.label;
    page.drawText(sanitizePdfText(label), {
      x: x + 18,
      y,
      size: 7,
      font,
      color: rgb(0.2, 0.24, 0.3),
    });
  });
  if (curves.length > legendCurves.length) {
    page.drawText(
      sanitizePdfText(`... et ${curves.length - legendCurves.length} autre(s) courbe(s)`),
      { x: margin, y: legendTop - legendRows * legendRowHeight - 2, size: 7, font, color: rgb(0.4, 0.45, 0.52) },
    );
  }

  const plotTop = legendTop - legendRows * legendRowHeight - 14;
  const plotBottom = 48;
  const plotLeft = 58;
  const plotRight = width - 28;
  const plotWidth = plotRight - plotLeft;
  const plotHeight = plotTop - plotBottom;

  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const curve of curves) {
    for (const point of curve.points) {
      if (point.y == null || !Number.isFinite(point.y)) continue;
      if (point.y < minY) minY = point.y;
      if (point.y > maxY) maxY = point.y;
    }
  }
  if (!Number.isFinite(minY) || !Number.isFinite(maxY)) {
    page.drawText(
      sanitizePdfText('Aucune courbe numérique disponible pour le graphique.'),
      { x: margin, y: height / 2, size: 11, font, color: rgb(0.3, 0.35, 0.42) },
    );
    return;
  }
  if (minY === maxY) {
    const pad = Math.abs(minY) > 0 ? Math.abs(minY) * 0.1 : 1;
    minY -= pad;
    maxY += pad;
  } else {
    const pad = (maxY - minY) * 0.06;
    minY -= pad;
    maxY += pad;
  }

  const gridColor = rgb(0.88, 0.9, 0.93);
  const axisColor = rgb(0.35, 0.4, 0.48);
  for (let step = 0; step <= 4; step++) {
    const ratio = step / 4;
    const y = plotBottom + ratio * plotHeight;
    page.drawLine({
      start: { x: plotLeft, y },
      end: { x: plotRight, y },
      thickness: 0.4,
      color: gridColor,
    });
    const value = minY + ratio * (maxY - minY);
    page.drawText(sanitizePdfText(formatNumber(value)), {
      x: margin,
      y: y - 3,
      size: 7,
      font,
      color: axisColor,
    });
  }
  for (let step = 0; step <= 5; step++) {
    const ratio = step / 5;
    const x = plotLeft + ratio * plotWidth;
    page.drawLine({
      start: { x, y: plotBottom },
      end: { x, y: plotTop },
      thickness: 0.4,
      color: gridColor,
    });
    const time = ratio * durationSec;
    const label = formatClock(time, false);
    const labelWidth = font.widthOfTextAtSize(label, 7);
    page.drawText(label, {
      x: Math.max(plotLeft, Math.min(plotRight - labelWidth, x - labelWidth / 2)),
      y: plotBottom - 12,
      size: 7,
      font,
      color: axisColor,
    });
  }
  page.drawLine({
    start: { x: plotLeft, y: plotBottom },
    end: { x: plotRight, y: plotBottom },
    thickness: 0.8,
    color: axisColor,
  });
  page.drawLine({
    start: { x: plotLeft, y: plotBottom },
    end: { x: plotLeft, y: plotTop },
    thickness: 0.8,
    color: axisColor,
  });

  for (const curve of curves) {
    const step = Math.max(1, Math.ceil(curve.points.length / 700));
    let previous: { x: number; y: number } | null = null;
    for (let index = 0; index < curve.points.length; index += step) {
      const point = curve.points[index];
      if (point.y == null || !Number.isFinite(point.y)) {
        previous = null;
        continue;
      }
      const px = plotLeft + Math.min(1, Math.max(0, point.x / durationSec)) * plotWidth;
      const py = plotBottom + ((point.y - minY) / (maxY - minY)) * plotHeight;
      if (previous) {
        page.drawLine({
          start: { x: previous.x, y: previous.y },
          end: { x: px, y: py },
          thickness: curve.thickness,
          color: curve.color,
        });
      }
      previous = { x: px, y: py };
    }
  }
}

function drawWaveformPage(
  pdf: PDFDocument,
  font: PDFFont,
  bold: PDFFont,
  audio: PdfAudioInfo,
  annex = 'B',
): void {
  const page = pdf.addPage(PAGE_LANDSCAPE);
  const width = PAGE_LANDSCAPE[0];
  const height = PAGE_LANDSCAPE[1];
  const margin = 42;
  page.drawText(sanitizePdfText(`Annexe ${annex} - Onde audio - ${audio.name}`), {
    x: margin,
    y: height - 32,
    size: 13,
    font: bold,
    color: rgb(0.08, 0.12, 0.2),
  });
  page.drawText(
    sanitizePdfText(`Durée audio : ${formatClock(audio.durationSec)}`),
    { x: margin, y: height - 48, size: 9, font, color: rgb(0.35, 0.4, 0.48) },
  );
  if (!audio.peaks || audio.peaks.length === 0) {
    page.drawText(sanitizePdfText("Onde audio indisponible pour ce fichier."), {
      x: margin,
      y: height / 2,
      size: 11,
      font,
      color: rgb(0.3, 0.35, 0.42),
    });
    return;
  }
  const plotLeft = 58;
  const plotRight = width - 28;
  const plotTop = height - 68;
  const plotBottom = 48;
  const plotWidth = plotRight - plotLeft;
  const plotHeight = plotTop - plotBottom;
  const centerY = plotBottom + plotHeight / 2;
  const halfHeight = plotHeight / 2;
  const gridColor = rgb(0.88, 0.9, 0.93);
  const axisColor = rgb(0.35, 0.4, 0.48);
  for (let step = 0; step <= 4; step++) {
    const y = plotBottom + (step / 4) * plotHeight;
    page.drawLine({
      start: { x: plotLeft, y },
      end: { x: plotRight, y },
      thickness: 0.4,
      color: gridColor,
    });
  }
  for (let step = 0; step <= 5; step++) {
    const x = plotLeft + (step / 5) * plotWidth;
    page.drawLine({
      start: { x, y: plotBottom },
      end: { x, y: plotTop },
      thickness: step === 0 || step === 5 ? 0.8 : 0.4,
      color: step === 0 || step === 5 ? axisColor : gridColor,
    });
    const label = formatClock((step / 5) * audio.durationSec, false);
    const labelWidth = font.widthOfTextAtSize(label, 7);
    page.drawText(label, {
      x: Math.max(plotLeft, Math.min(plotRight - labelWidth, x - labelWidth / 2)),
      y: plotBottom - 12,
      size: 7,
      font,
      color: axisColor,
    });
  }
  page.drawLine({
    start: { x: plotLeft, y: centerY },
    end: { x: plotRight, y: centerY },
    thickness: 0.4,
    color: gridColor,
  });
  const peaks = audio.peaks;
  const barCount = Math.min(900, Math.max(1, peaks.length));
  const groupSize = peaks.length / barCount;
  const waveColor = rgb(0.3, 0.63, 1);
  for (let bar = 0; bar < barCount; bar++) {
    const start = Math.floor(bar * groupSize);
    const end = Math.max(start + 1, Math.floor((bar + 1) * groupSize));
    let peak = 0;
    for (let index = start; index < end && index < peaks.length; index++) {
      const value = Math.abs(peaks[index]);
      if (value > peak) peak = value;
    }
    const amplitude = Math.min(1, peak);
    if (amplitude <= 0) continue;
    const x = plotLeft + ((bar + 0.5) / barCount) * plotWidth;
    page.drawLine({
      start: { x, y: centerY - amplitude * halfHeight },
      end: { x, y: centerY + amplitude * halfHeight },
      thickness: 0.7,
      color: waveColor,
    });
  }
}

export async function buildPdfReport(input: PdfReportInput): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const writer = new PdfWriter(pdf, font, bold);
  const { series, vehicle, ecus, formulas, units, interpretation } = input;
  const generatedAt = input.generatedAt ?? new Date();
  const durationSec = series.durationMs / 1000;
  const rate = durationSec > 0 ? series.rows.length / durationSec : 0;

  writer.title(
    'Rapport d’analyse EV Data Viewer',
    `Fichier : ${series.fileName}  ·  Généré le ${formatTimestampLocal(generatedAt.getTime())}`,
  );

  writer.sectionTitle('Véhicule');
  const vehicleEntries: Array<[string, string]> = [];
  const addVehicle = (label: string, value: string) => {
    if (value.trim()) vehicleEntries.push([label, value.trim()]);
  };
  addVehicle('Année', vehicle.year);
  addVehicle('Modèle', vehicle.model);
  addVehicle('Finition', vehicle.trim);
  addVehicle('Batterie', vehicle.battery);
  addVehicle('Pays', vehicle.country);
  addVehicle('Dongle OBD2', vehicle.dongle);
  if (vehicleEntries.length > 0) {
    writer.keyValue(vehicleEntries);
  } else {
    writer.paragraph('Informations véhicule non renseignées (menu Paramètres).', {
      size: 9.5,
      color: rgb(0.4, 0.45, 0.52),
    });
  }

  writer.sectionTitle('Fichiers analysés');
  const fileEntries: Array<[string, string]> = [['CSV continu', series.fileName]];
  if (input.audio) {
    fileEntries.push([
      'Audio',
      `${input.audio.name} (${formatClock(input.audio.durationSec)})`,
    ]);
  } else {
    fileEntries.push(['Audio', 'Aucun']);
  }
  fileEntries.push([
    'Transcript',
    input.transcript.length > 0 ? `${input.transcript.length} séquence(s)` : 'Aucun',
  ]);
  fileEntries.push([
    'Interprétation',
    input.interpretationText.trim() ? 'Incluse ci-dessous' : 'Aucune',
  ]);
  writer.keyValue(fileEntries);

  writer.sectionTitle('Calculateurs concernés');
  const addresses: string[] = [];
  const seenAddresses = new Set<string>();
  for (const row of series.rows) {
    const address = normalizeEcuAddress(row.ecu);
    if (!address || seenAddresses.has(address)) continue;
    seenAddresses.add(address);
    addresses.push(address);
  }
  if (addresses.length === 0) {
    writer.paragraph('Aucun ECU identifié dans les données.', { size: 9.5 });
  } else {
    const rows = addresses.map((address) => {
      const matchingRow = series.rows.find((row) => normalizeEcuAddress(row.ecu) === address);
      const ecu =
        ecus.find((entry) => normalizeEcuAddress(entry.address) === address) ??
        ecus.find(
          (entry) =>
            !!matchingRow?.ecuName &&
            entry.name.toUpperCase() === matchingRow.ecuName.trim().toUpperCase(),
        );
      return [
        `ECU ${address}${ecu ? ` — ${ecu.name}` : ''}`,
        ecu ? formatEcuDetails(ecu) : 'Informations calculateur indisponibles',
      ];
    });
    writer.table(['Calculateur', 'Détails'], rows, [2.2, 3.8], { size: 8.5 });
  }

  writer.sectionTitle('Synthèse des données');
  const ecuCount = new Set(series.rows.map((row) => normalizeEcuAddress(row.ecu))).size;
  writer.bullets([
    `Durée : ${formatClock(durationSec)}`,
    `Mesures : ${series.rows.length} (${formatNumber(rate)} mesures/s)`,
    `Paramètres suivis : ${series.parameters.length}`,
    `ECU : ${ecuCount}`,
    input.interpretation.analogSummaries.length > 0
      ? `Paramètres analogiques moyennés : ${input.interpretation.analogSummaries.length}`
      : 'Paramètres analogiques moyennés : aucun',
  ]);
  writer.table(
    ['ECU/DID', 'Paramètre', 'Points', 'Formule', 'Unité'],
    series.parameters.map((parameter) => [
      `${parameter.ecu}/${parameter.did}`,
      parameter.name,
      String(parameter.points.length),
      formulas[parameter.key]?.trim() || '—',
      units[parameter.key]?.trim() || '—',
    ]),
    [1.1, 2.5, 0.6, 1.6, 0.7],
    { size: 8 },
  );

  writer.sectionTitle('Valeurs moyennes (paramètres analogiques)');
  if (interpretation.analogSummaries.length === 0) {
    writer.paragraph('Aucun paramètre analogique détecté.', { size: 9.5 });
  } else {
    writer.table(
      ['Paramètre', 'Moyenne', 'Min', 'Max', 'Mesures'],
      interpretation.analogSummaries.map((summary) => {
        const suffix = summary.unit ? ` ${summary.unit}` : '';
        return [
          summary.label,
          `${formatNumber(summary.mean)}${suffix}`,
          `${formatNumber(summary.min)}${suffix}`,
          `${formatNumber(summary.max)}${suffix}`,
          String(summary.count),
        ];
      }),
      [3, 1.1, 1, 1, 0.7],
      { size: 8 },
    );
  }

  writer.sectionTitle('Chronologie des changements');
  if (interpretation.transitions.length === 0) {
    writer.paragraph("Aucun changement d'état détecté.", { size: 9.5 });
  } else {
    const maxTransitions = 150;
    writer.table(
      ['Temps', 'Paramètre', 'Transition'],
      interpretation.transitions.slice(0, maxTransitions).map((transition) => [
        formatClock(transition.timeSec),
        transition.parameterLabel,
        `${transition.from} -> ${transition.to}`,
      ]),
      [0.9, 3, 1.5],
      { size: 8 },
    );
    if (interpretation.transitions.length > maxTransitions) {
      writer.paragraph(
        `… et ${interpretation.transitions.length - maxTransitions} autre(s) changement(s) (liste tronquée).`,
        { size: 8.5, color: rgb(0.4, 0.45, 0.52) },
      );
    }
  }

  writer.sectionTitle('Transcript');
  if (input.transcript.length === 0) {
    writer.paragraph('Aucun transcript disponible.', { size: 9.5 });
  } else {
    for (const entry of input.transcript) {
      writer.paragraph(`${entry.time} — ${entry.text}`, {
        size: 9,
        lineHeight: 1.32,
        gapAfter: 3,
      });
    }
  }

  writer.sectionTitle('Interprétation');
  if (!input.interpretationText.trim()) {
    writer.paragraph('Aucune interprétation générée.', { size: 9.5 });
  } else {
    writer.paragraph(input.interpretationText, { size: 9, lineHeight: 1.35, gapAfter: 4 });
  }

  const curves = buildCurves(input);
  const chartDurationSec = series.durationMs / 1000;
  drawChartPage(
    pdf,
    font,
    bold,
    `Annexe A - Graphique des paramètres - ${series.fileName}`,
    curves.filter((curve) => curve.kind === 'raw'),
    chartDurationSec,
  );
  const unitGroups = buildUnitChartGroups(input, curves);
  unitGroups.forEach((group, index) => {
    const suffix = unitGroups.length > 1 ? `.${index + 1}` : '';
    drawChartPage(
      pdf,
      font,
      bold,
      `Annexe B${suffix} - Graphique par unité : ${group.label} - ${series.fileName}`,
      group.curves,
      chartDurationSec,
    );
  });
  if (input.audio) {
    drawWaveformPage(pdf, font, bold, input.audio, unitGroups.length > 0 ? 'C' : 'B');
  }

  const pages = writer.pages;
  pages.forEach((page, index) => {
    const { width, height } = page.getSize();
    page.drawText(sanitizePdfText(series.fileName), {
      x: 42,
      y: 18,
      size: 7.5,
      font,
      color: rgb(0.5, 0.55, 0.62),
    });
    const footer = `Page ${index + 1} / ${pages.length}`;
    const footerWidth = font.widthOfTextAtSize(footer, 7.5);
    page.drawText(footer, {
      x: width - 42 - footerWidth,
      y: 18,
      size: 7.5,
      font,
      color: rgb(0.5, 0.55, 0.62),
    });
    void height;
  });

  return pdf.save();
}

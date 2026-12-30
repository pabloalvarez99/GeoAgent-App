import { read, SSF, utils, type WorkBook } from 'xlsx';

// ── Tipos de resultado ───────────────────────────────────────────────────────
export type RowError = { row: number; field: string; message: string; value: string };

export interface ParseResult {
  valid: any[];
  errors: RowError[];
}

// ── Columnas ─────────────────────────────────────────────────────────────────
// Los nombres se comparan sin mayúsculas, tildes ni separadores: «Inclinación»,
// «inclinacion» e «INCLINACION» son la misma columna. Una columna que no se
// reconoce termina en un valor por defecto, y en un sondaje eso cambia su dirección.
const COLUMNS = {
  code: ['code', 'codigo', 'station'],
  latitude: ['latitude', 'latitud', 'lat'],
  longitude: ['longitude', 'longitud', 'lon', 'lng'],
  altitude: ['altitude', 'altitud', 'elev', 'elevation'],
  date: ['date', 'fecha'],
  geologist: ['geologist', 'geologo'],
  description: ['description', 'descripcion'],
  weatherConditions: ['weatherconditions', 'clima', 'condicionesclima'],

  holeId: ['holeid', 'idsondaje', 'sondajeid', 'sondaje'],
  plannedDepth: ['planneddepth', 'profundidad', 'depth', 'profplanificada'],
  actualDepth: ['actualdepth', 'profundidadreal'],
  azimuth: ['azimuth', 'azimut'],
  inclination: ['inclination', 'inclinacion', 'dip'],
  type: ['type', 'tipo'],
  status: ['status', 'estado'],
  startDate: ['startdate', 'fechainicio'],
  endDate: ['enddate', 'fechafin'],
  notes: ['notes', 'notas'],

  fromDepth: ['from', 'desde'],
  toDepth: ['to', 'hasta'],
  rockType: ['rocktype', 'tiporoca'],
  rockGroup: ['rockgroup', 'gruporoca'],
  color: ['color'],
  texture: ['texture', 'textura'],
  grainSize: ['grainsize', 'tamano', 'tamanograno'],
  mineralogy: ['mineralogy', 'mineralogia'],
  alteration: ['alteration', 'alteracion'],
  alterationIntensity: ['alterationintensity', 'intensidadalteracion'],
  mineralization: ['mineralization', 'mineralizacion'],
  mineralizationPercent: ['mineralizationpercent', 'porcmineralizacion'],
  rqd: ['rqd'],
  recovery: ['recovery', 'recuperacion'],
} as const;

type Column = keyof typeof COLUMNS;

const normalizeKey = (key: string) =>
  key.normalize('NFD').toLowerCase().replace(/[^a-z0-9]/g, '');

/** Número de una celda: undefined si está vacía, NaN si no se puede leer con seguridad. */
function toNumber(cell: unknown, isCoordinate: boolean): number | undefined {
  if (typeof cell === 'number') return cell;
  const text = String(cell ?? '')
    .trim()
    .replace(/^\u2212/, '-')
    .replace(/\s*[m%°]$/, '');
  if (text === '') return undefined;
  if (/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(text)) return Number(text);
  // «1,850» puede ser 1850 o 1,85. En una coordenada solo puede ser decimal.
  if (!isCoordinate && /^[+-]?[1-9]\d{0,2},\d{3}$/.test(text)) return NaN;
  if (/^[+-]?\d+,\d+$/.test(text)) return Number(text.replace(',', '.'));
  return NaN;
}

class InvalidCell extends Error {
  constructor(readonly field: string, message: string, readonly value: string) {
    super(message);
  }
}

class Row {
  private readonly cells = new Map<string, unknown>();

  constructor(raw: Record<string, unknown>) {
    for (const [key, value] of Object.entries(raw)) {
      const name = normalizeKey(key);
      if (!this.cells.has(name)) this.cells.set(name, value);
    }
  }

  private cell(column: Column): unknown {
    for (const alias of COLUMNS[column]) {
      const value = this.cells.get(alias);
      if (value != null && value !== '') return value;
    }
    return undefined;
  }

  raw(column: Column): string {
    return String(this.cell(column) ?? '').trim();
  }

  text(column: Column): string | undefined {
    return this.raw(column) || undefined;
  }

  required(column: Column, field: string = column): string {
    const value = this.raw(column);
    if (!value) throw new InvalidCell(field, 'campo requerido vacío', '');
    return value;
  }

  /** Vacía: undefined. Escrita pero ilegible o fuera de rango: error, nunca otro valor. */
  number(
    column: Column,
    message: string,
    { min = -Infinity, max = Infinity, field = column as string } = {},
  ): number | undefined {
    const value = toNumber(this.cell(column), column === 'latitude' || column === 'longitude');
    if (value === undefined) return undefined;
    if (!(value >= min && value <= max)) throw new InvalidCell(field, message, this.raw(column));
    return value;
  }

  requiredNumber(column: Column, message: string, options: { min?: number; max?: number; field?: string } = {}): number {
    const value = this.number(column, message, options);
    if (value === undefined) throw new InvalidCell(options.field ?? column, message, '');
    return value;
  }

  /** Excel guarda las fechas como un número de días. */
  date(column: Column): string | undefined {
    const cell = this.cell(column);
    if (typeof cell !== 'number') return this.text(column);
    const d = SSF.parse_date_code(cell);
    if (!d) return this.text(column);
    return [String(d.y).padStart(4, '0'), String(d.m).padStart(2, '0'), String(d.d).padStart(2, '0')].join('-');
  }
}

// ── Validación de filas ──────────────────────────────────────────────────────
const coordinates = (row: Row) => ({
  latitude: row.requiredNumber('latitude', 'latitud inválida (debe ser -90 a 90)', { min: -90, max: 90 }),
  longitude: row.requiredNumber('longitude', 'longitud inválida (debe ser -180 a 180)', { min: -180, max: 180 }),
  altitude: row.number('altitude', 'altitud inválida'),
});

function stationFrom(row: Row) {
  return {
    code: row.required('code'),
    ...coordinates(row),
    date: row.date('date') ?? new Date().toISOString().split('T')[0],
    geologist: row.text('geologist') ?? 'Importado',
    description: row.raw('description'),
    weatherConditions: row.text('weatherConditions'),
  };
}

function drillHoleFrom(row: Row) {
  const holeId = row.required('holeId');
  const position = coordinates(row);
  const depthMessage = 'profundidad planificada inválida (debe ser > 0)';
  const plannedDepth = row.requiredNumber('plannedDepth', depthMessage);
  if (plannedDepth <= 0) throw new InvalidCell('plannedDepth', depthMessage, row.raw('plannedDepth'));
  return {
    holeId,
    ...position,
    azimuth: row.number('azimuth', 'azimut inválido (debe ser 0 a 360)', { min: 0, max: 360 }) ?? 0,
    inclination:
      row.number('inclination', 'inclinación inválida (debe ser -90, vertical, a 0, horizontal)', { min: -90, max: 0 }) ?? -90,
    plannedDepth,
    actualDepth: row.number('actualDepth', 'profundidad real inválida', { min: 0 }) || undefined,
    type: row.text('type') ?? 'DDH',
    status: row.text('status') ?? 'Planificado',
    geologist: row.text('geologist') ?? 'Importado',
    startDate: row.date('startDate'),
    endDate: row.date('endDate'),
    notes: row.text('notes'),
  };
}

function intervalFrom(row: Row, holeIdToDocId: Record<string, string>) {
  const holeId = row.required('holeId', 'HoleID');
  const drillHoleId = holeIdToDocId[holeId];
  if (!drillHoleId) throw new InvalidCell('HoleID', 'sondaje no existe en este proyecto', holeId);

  const fromDepth = row.requiredNumber('fromDepth', 'profundidad inicial inválida', { min: 0, field: 'From' });
  const toDepth = row.requiredNumber('toDepth', 'profundidad final inválida', { field: 'To' });
  if (fromDepth >= toDepth)
    throw new InvalidCell('From/To', '"Desde" debe ser menor que "Hasta"', `${fromDepth} ≥ ${toDepth}`);

  const percent = { min: 0, max: 100 };
  return {
    drillHoleId,
    fromDepth,
    toDepth,
    rockType: row.required('rockType', 'RockType'),
    rockGroup: row.required('rockGroup', 'RockGroup'),
    color: row.text('color') ?? 'Sin color',
    texture: row.text('texture') ?? 'Sin textura',
    grainSize: row.text('grainSize') ?? 'Media',
    mineralogy: row.raw('mineralogy'),
    alteration: row.text('alteration'),
    alterationIntensity: row.text('alterationIntensity'),
    mineralization: row.text('mineralization'),
    mineralizationPercent: row.number('mineralizationPercent', 'porcentaje inválido (debe ser 0 a 100)', percent),
    rqd: row.number('rqd', 'RQD inválido (debe ser 0 a 100)', percent),
    recovery: row.number('recovery', 'recuperación inválida (debe ser 0 a 100)', percent),
    notes: row.text('notes'),
  };
}

// ── Lectura del archivo ──────────────────────────────────────────────────────
function readWorkbook(bytes: Uint8Array): WorkBook {
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b; // .xlsx
  const isOle = bytes[0] === 0xd0 && bytes[1] === 0xcf; // .xls
  if (isZip || isOle) return read(bytes, { type: 'array' });

  // CSV: UTF-8, o la codificación de Excel en Windows si no lo es.
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder('windows-1252').decode(bytes);
  }
  // raw: sin él, «-33,4569» se lee como -334569 y «2026-04-15» como 46126.83.
  return read(text, { type: 'string', raw: true });
}

async function parseRows(file: File, build: (row: Row) => object): Promise<ParseResult> {
  let rows: Record<string, unknown>[];
  try {
    const workbook = readWorkbook(new Uint8Array(await file.arrayBuffer()));
    rows = utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]]);
  } catch {
    return {
      valid: [],
      errors: [{ row: 0, field: 'archivo', message: 'No se pudo leer el archivo. Verifica que sea .xlsx o .csv válido.', value: file.name.slice(0, 40) }],
    };
  }

  const result: ParseResult = { valid: [], errors: [] };
  rows.forEach((raw, i) => {
    try {
      result.valid.push(build(new Row(raw)));
    } catch (err) {
      if (!(err instanceof InvalidCell)) throw err;
      // __rowNum__ es la fila real de la hoja; las filas vacías no llegan aquí.
      const row = ((raw as { __rowNum__?: number }).__rowNum__ ?? i + 1) + 1;
      result.errors.push({ row, field: err.field, message: err.message, value: err.value.slice(0, 40) });
    }
  });
  return result;
}

export function parseFile(file: File, type: 'stations' | 'drillholes'): Promise<ParseResult> {
  return parseRows(file, type === 'stations' ? stationFrom : drillHoleFrom);
}

export function parseIntervalFile(file: File, holeIdToDocId: Record<string, string>): Promise<ParseResult> {
  return parseRows(file, (row) => intervalFrom(row, holeIdToDocId));
}

// ── Plantillas ──
export const TEMPLATES = {
  stations: {
    filename: 'plantilla_estaciones.csv',
    headers: ['Codigo', 'Geologo', 'Descripcion', 'Latitud', 'Longitud', 'Altitud', 'Fecha', 'CondicionesClima'],
    example: ['EST-001', 'Juan Perez', 'Afloramiento granítico', '-33.4569', '-70.6483', '850', '2026-04-15', 'Despejado'],
  },
  drillholes: {
    filename: 'plantilla_sondajes.csv',
    headers: ['HoleID', 'Tipo', 'Geologo', 'Latitud', 'Longitud', 'Altitud', 'Azimut', 'Inclinacion', 'ProfPlanificada', 'Estado', 'Notas'],
    example: ['DDH-001', 'Diamantina', 'Ana Lopez', '-33.4571', '-70.6480', '855', '270', '-60', '200', 'En Progreso', 'Inicio de campaña'],
  },
  intervals: {
    filename: 'plantilla_intervalos.csv',
    headers: ['HoleID', 'Desde', 'Hasta', 'TipoRoca', 'GrupoRoca', 'Color', 'Textura', 'TamanoGrano', 'Mineralogia', 'RQD', 'Recuperacion', 'Notas'],
    example: ['DDH-001', '0', '5.5', 'Andesita', 'Ignea', 'Gris Medio', 'Afanitica', 'Fina', 'Cuarzo Plagioclasa', '85', '92', 'Zona alterada'],
  },
} as const;

// SmartNFC Core · E1.9 — textos y límites del retiro de un lote, compartidos por el servidor y la pantalla. Sin acceso a datos.
export const RETIRE_CAUSES = {
  PRIVATE_FILE_LOST: "Se perdió el archivo privado y nadie ajeno pudo verlo",
  PRIVATE_FILE_EXPOSED: "El archivo privado quedó expuesto o alguien ajeno pudo verlo",
  OTHER: "Otra causa",
} as const;
export type RetireCause = keyof typeof RETIRE_CAUSES;
export const RETIRE_TEXT_MIN = 10;
export const RETIRE_TEXT_MAX = 300;

export type CoreRetirePreview = {
  batchId: string; ref: string; label: string; total: number; toRetire: number; previouslyRetired: number; alreadyRetired: boolean;
  /** Piezas que existen o podrían existir, según los registros. */
  physical: { handedOffOrders: string[]; receivedPieces: number; advancedUnits: number; reconciledUnits: number; activeCards: number };
  /** Hay constancia de piezas o tarjetas: exige declarar qué se hizo con ellas. */
  needsPieces: boolean;
  blockers: string[]; warnings: string[];
};
export type CoreRetireInput = {
  batchId: string; confirmRef: string; confirmCount: number; cause: RetireCause; reason: string;
  /** Archivo perdido: se buscó en todas las copias y respaldos. */
  searched: boolean;
  /** Archivo perdido: nadie ajeno pudo acceder a él. Ante la duda, la causa es PRIVATE_FILE_EXPOSED. */
  notExposed: boolean;
  /** Qué se hizo con las piezas y tarjetas (obligatorio si needsPieces). */
  pieces: string;
  /** Unidades conciliadas: ninguna se vendió ni se entregó. */
  noneDelivered: boolean;
  confirmPartial: boolean; understood: boolean;
};

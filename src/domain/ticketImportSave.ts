import type { TicketImportRecord } from './ticketImport';
import type { TicketPreviewRow } from './ticketImportPreview';

export const TICKET_IMPORT_BATCH_SIZE = 500;

export type TicketUpsertRecord = Omit<TicketImportRecord, 'ticketStatusGroup'> & {
  last_uploaded_at: string;
};

export function buildTicketUpsertRows(
  rows: readonly TicketPreviewRow[],
  uploadedAt: string,
): TicketUpsertRecord[] {
  return rows
    .filter(({ status }) => status === 'new' || status === 'updated')
    .map(({ ticket }) => ({
      case_id: ticket.case_id,
      priority_key: ticket.priority_key,
      priority_id: ticket.priority_id,
      status_raw: ticket.status_raw,
      slm_raw: ticket.slm_raw,
      slm_status: ticket.slm_status,
      created_at: ticket.created_at,
      resolved_at: ticket.resolved_at,
      modified_at: ticket.modified_at,
      description: ticket.description,
      layer2_raw: ticket.layer2_raw,
      layer2_key: ticket.layer2_key,
      layer3_raw: ticket.layer3_raw,
      layer3_key: ticket.layer3_key,
      school_id: ticket.school_id,
      school_no_raw: ticket.school_no_raw,
      building_name: ticket.building_name,
      school_type: ticket.school_type,
      reopened: ticket.reopened,
      needs_attention: ticket.needs_attention,
      last_uploaded_at: uploadedAt,
    }));
}

export class TicketImportSaveError extends Error {
  constructor(
    message: string,
    readonly savedRecords: number,
  ) {
    super(message);
    this.name = 'TicketImportSaveError';
  }
}

function errorMessage(reason: unknown): string {
  if (reason instanceof Error) return reason.message;
  if (typeof reason === 'object' && reason !== null && 'message' in reason) {
    return String(reason.message);
  }
  return String(reason);
}

export async function upsertTicketRowsInBatches(
  rows: readonly TicketUpsertRecord[],
  upsertBatch: (batch: readonly TicketUpsertRecord[]) => Promise<{ error: unknown | null }>,
): Promise<number> {
  let savedRecords = 0;
  for (let offset = 0; offset < rows.length; offset += TICKET_IMPORT_BATCH_SIZE) {
    const batch = rows.slice(offset, offset + TICKET_IMPORT_BATCH_SIZE);
    try {
      const { error } = await upsertBatch(batch);
      if (error) {
        throw new TicketImportSaveError(
          `فشل حفظ الدفعة ${Math.floor(offset / TICKET_IMPORT_BATCH_SIZE) + 1}: ${errorMessage(error)}`,
          savedRecords,
        );
      }
      savedRecords += batch.length;
    } catch (reason) {
      if (reason instanceof TicketImportSaveError) throw reason;
      throw new TicketImportSaveError(
        `تعذر حفظ الدفعة ${Math.floor(offset / TICKET_IMPORT_BATCH_SIZE) + 1}: ${errorMessage(reason)}`,
        savedRecords,
      );
    }
  }
  return savedRecords;
}

import { describe, expect, it } from 'vitest';
import {
  getTaskResponsibleDetails,
  getTaskUnassignedReason,
  type TaskAssignmentReferences,
  type TaskAssignmentTicket,
} from './ticketTaskAssignment';

const references: TaskAssignmentReferences = {
  categories: [
    { id: 'maintenance', key: 'صيانة', responsibility: 'maintenance' },
    { id: 'uncategorized', key: 'غير مصنف', responsibility: 'none' },
  ],
  layerMappings: [{
    kind: 'layer2',
    raw_key: 'اعمال الصيانة',
    category_id: 'maintenance',
    override_category_id: null,
    responsibility_override: null,
  }],
  currentSupervisors: [],
};

function createTicket(overrides: Partial<TaskAssignmentTicket> = {}): TaskAssignmentTicket {
  return {
    category_key: 'صيانة',
    responsibility_override: null,
    school_id: 'school-1',
    layer2_key: 'اعمال الصيانة',
    layer3_key: null,
    ...overrides,
  };
}

describe('task ticket assignment reasons', () => {
  it('identifies a missing school supervisor', () => {
    expect(getTaskUnassignedReason(createTicket(), references)).toBe('مدرسة بلا مشرف');
  });

  it('prioritizes an unmapped layer text as the assignment reason', () => {
    expect(getTaskUnassignedReason(createTicket({
      category_key: 'غير مصنف',
      layer3_key: 'نص طبقة جديد',
    }), references)).toBe('نص طبقة غير مربوط');
  });

  it('distinguishes categories that do not require an assignee', () => {
    expect(getTaskUnassignedReason(createTicket({
      category_key: 'غير مصنف',
      layer2_key: null,
    }), references)).toBe('الفئة لا تتطلب مسؤولًا');
  });

  it('does not report assigned tickets as unassigned', () => {
    const assignedReferences: TaskAssignmentReferences = {
      ...references,
      currentSupervisors: [{
        school_id: 'school-1',
        maintenance_supervisor_id: 'supervisor-1',
        maintenance_supervisor_name: 'مشرف الصيانة',
        cleaning_supervisor_id: null,
        cleaning_supervisor_name: null,
      }],
    };
    const ticket = createTicket();

    expect(getTaskResponsibleDetails(ticket, assignedReferences)).toEqual({
      name: 'مشرف الصيانة',
      role: 'مشرف صيانة',
    });
    expect(getTaskUnassignedReason(ticket, assignedReferences)).toBeNull();
  });
});

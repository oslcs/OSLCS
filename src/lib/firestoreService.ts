import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  type Unsubscribe,
} from 'firebase/firestore';
import type {
  ActivityAction,
  ActivityLogRecord,
  CardType,
  DownloadFormat,
  DownloadRecord,
  EmployeeRecord,
} from '../types/oslcs';
import { db, handleFirestoreError, OperationType } from './firebase';

function toDate(value: unknown): Date {
  if (value instanceof Timestamp) return value.toDate();
  if (value instanceof Date) return value;
  return new Date();
}

function generateId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now()}_${rand}`;
}

export interface SubmitEmployeeInput {
  fullName: string;
  designation: string;
  mobileNumber: string;
  photoDataUrl: string;
  actor?: string;
}

export async function submitEmployeeApplication(
  input: SubmitEmployeeInput
): Promise<EmployeeRecord> {
  const cleanName = input.fullName.trim().replace(/\s+/g, ' ');
  const cleanDesig = input.designation.trim().replace(/\s+/g, ' ');
  const cleanMobile = input.mobileNumber.trim();

  if (cleanName.length < 2 || cleanName.length > 80) {
    throw new Error('Full Name must be between 2 and 80 characters.');
  }
  if (cleanDesig.length < 2 || cleanDesig.length > 80) {
    throw new Error('Designation must be between 2 and 80 characters.');
  }
  if (!/^[6-9][0-9]{9}$/.test(cleanMobile)) {
    throw new Error('Please enter a valid 10-digit Indian mobile number.');
  }
  if (!/^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(input.photoDataUrl)) {
    throw new Error('Please upload a valid employee photograph.');
  }

  const employeeId = generateId('emp');
  const logId = generateId('log');
  const year = 2024;
  const STARTING_SEQUENCE = 10107;

  try {
    const result = await runTransaction(db, async (tx) => {
      const counterRef = doc(db, 'counters', 'oslcs2024_sequence');
      const counterSnap = await tx.get(counterRef);
      const nextCount = counterSnap.exists()
        ? Math.max(STARTING_SEQUENCE, Number(counterSnap.data().count || 10106) + 1)
        : STARTING_SEQUENCE;

      const padded = String(nextCount).padStart(5, '0');
      const employeeCode = `OSLCS${year}/${padded}`;
      const codeKey = `OSLCS${year}_${padded}`;
      const applicationNumber = `APP${year}-${padded}`;

      const codeLockRef = doc(db, 'employee_codes', codeKey);
      const employeeRef = doc(db, 'employees', employeeId);
      const logRef = doc(db, 'activity_logs', logId);

      const nowTs = serverTimestamp();

      if (counterSnap.exists()) {
        tx.update(counterRef, {
          count: nextCount,
          updatedAt: nowTs,
        });
      } else {
        tx.set(counterRef, {
          count: nextCount,
          updatedAt: nowTs,
        });
      }

      tx.set(codeLockRef, {
        employeeCode,
        employeeId,
        createdAt: nowTs,
      });

      tx.set(employeeRef, {
        applicationNumber,
        employeeCode,
        codeKey,
        fullName: cleanName.toUpperCase(),
        designation: cleanDesig.toUpperCase(),
        mobileNumber: cleanMobile,
        photoDataUrl: input.photoDataUrl,
        status: 'approved',
        submittedAt: nowTs,
        updatedAt: nowTs,
      });

      tx.set(logRef, {
        action: 'REGISTERED' satisfies ActivityAction,
        employeeId,
        employeeCode,
        employeeName: cleanName.toUpperCase(),
        actor: (input.actor || cleanName.toUpperCase()).slice(0, 120),
        details: `Official ID card issued (${employeeCode}) for ${cleanDesig.toUpperCase()}.`,
        createdAt: nowTs,
      });

      return {
        id: employeeId,
        applicationNumber,
        employeeCode,
        codeKey,
        fullName: cleanName.toUpperCase(),
        designation: cleanDesig.toUpperCase(),
        mobileNumber: cleanMobile,
        photoDataUrl: input.photoDataUrl,
        status: 'approved' as const,
        submittedAt: new Date(),
        updatedAt: new Date(),
      };
    });

    return result;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `employees/${employeeId}`);
  }
}

export async function logCardDownload(params: {
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  format: DownloadFormat;
  cardType: CardType;
  actor: string;
}): Promise<void> {
  const downloadId = generateId('dl');
  const logId = generateId('log');
  try {
    await setDoc(doc(db, 'downloads', downloadId), {
      employeeId: params.employeeId,
      employeeCode: params.employeeCode,
      employeeName: params.employeeName.slice(0, 80),
      format: params.format,
      cardType: params.cardType,
      actor: params.actor.slice(0, 120),
      downloadedAt: serverTimestamp(),
    });
    await setDoc(doc(db, 'activity_logs', logId), {
      action: 'DOWNLOADED' satisfies ActivityAction,
      employeeId: params.employeeId,
      employeeCode: params.employeeCode,
      employeeName: params.employeeName.slice(0, 80),
      actor: params.actor.slice(0, 120),
      details: `${params.cardType} ID card exported as ${params.format} (${params.employeeCode}).`,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    console.warn('Unable to record download telemetry:', error);
  }
}

export function subscribeEmployees(
  onData: (employees: EmployeeRecord[]) => void,
  onError: (error: Error) => void
): Unsubscribe {
  const q = query(collection(db, 'employees'), orderBy('submittedAt', 'desc'));
  return onSnapshot(
    q,
    (snapshot) => {
      const rows: EmployeeRecord[] = snapshot.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          id: docSnap.id,
          applicationNumber: String(d.applicationNumber || ''),
          employeeCode: String(d.employeeCode || ''),
          codeKey: String(d.codeKey || ''),
          fullName: String(d.fullName || ''),
          designation: String(d.designation || ''),
          mobileNumber: String(d.mobileNumber || ''),
          photoDataUrl: String(d.photoDataUrl || ''),
          status: (d.status as EmployeeRecord['status']) || 'pending',
          submittedAt: toDate(d.submittedAt),
          updatedAt: toDate(d.updatedAt),
          reviewedBy: typeof d.reviewedBy === 'string' ? d.reviewedBy : undefined,
          reviewedAt: d.reviewedAt ? toDate(d.reviewedAt) : undefined,
          rejectionReason: typeof d.rejectionReason === 'string' ? d.rejectionReason : undefined,
        };
      });
      onData(rows);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'employees');
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export function subscribeDownloads(
  onData: (downloads: DownloadRecord[]) => void,
  onError: (error: Error) => void
): Unsubscribe {
  const q = query(collection(db, 'downloads'), orderBy('downloadedAt', 'desc'));
  return onSnapshot(
    q,
    (snapshot) => {
      const rows: DownloadRecord[] = snapshot.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          id: docSnap.id,
          employeeId: String(d.employeeId || ''),
          employeeCode: String(d.employeeCode || ''),
          employeeName: String(d.employeeName || ''),
          format: (d.format as DownloadFormat) || 'PNG',
          cardType: (d.cardType as CardType) || 'PREVIEW',
          actor: String(d.actor || ''),
          downloadedAt: toDate(d.downloadedAt),
        };
      });
      onData(rows);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'downloads');
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export function subscribeActivityLogs(
  onData: (logs: ActivityLogRecord[]) => void,
  onError: (error: Error) => void
): Unsubscribe {
  const q = query(collection(db, 'activity_logs'), orderBy('createdAt', 'desc'));
  return onSnapshot(
    q,
    (snapshot) => {
      const rows: ActivityLogRecord[] = snapshot.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          id: docSnap.id,
          action: (d.action as ActivityAction) || 'REGISTERED',
          employeeId: typeof d.employeeId === 'string' ? d.employeeId : undefined,
          employeeCode: typeof d.employeeCode === 'string' ? d.employeeCode : undefined,
          employeeName: typeof d.employeeName === 'string' ? d.employeeName : undefined,
          actor: String(d.actor || ''),
          details: String(d.details || ''),
          createdAt: toDate(d.createdAt),
        };
      });
      onData(rows);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'activity_logs');
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function approveEmployeeApplication(
  employee: EmployeeRecord,
  adminActor: string
): Promise<void> {
  const path = `employees/${employee.id}`;
  try {
    await updateDoc(doc(db, 'employees', employee.id), {
      status: 'approved',
      reviewedBy: adminActor.slice(0, 120),
      reviewedAt: serverTimestamp(),
      rejectionReason: '',
      updatedAt: serverTimestamp(),
    });
    await setDoc(doc(db, 'activity_logs', generateId('log')), {
      action: 'APPROVED' satisfies ActivityAction,
      employeeId: employee.id,
      employeeCode: employee.employeeCode,
      employeeName: employee.fullName,
      actor: adminActor.slice(0, 120),
      details: `Approved ID card application ${employee.applicationNumber} (${employee.employeeCode}).`,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function rejectEmployeeApplication(
  employee: EmployeeRecord,
  reason: string,
  adminActor: string
): Promise<void> {
  const path = `employees/${employee.id}`;
  const cleanReason = reason.trim().slice(0, 240) || 'Rejected by administrator';
  try {
    await updateDoc(doc(db, 'employees', employee.id), {
      status: 'rejected',
      reviewedBy: adminActor.slice(0, 120),
      reviewedAt: serverTimestamp(),
      rejectionReason: cleanReason,
      updatedAt: serverTimestamp(),
    });
    await setDoc(doc(db, 'activity_logs', generateId('log')), {
      action: 'REJECTED' satisfies ActivityAction,
      employeeId: employee.id,
      employeeCode: employee.employeeCode,
      employeeName: employee.fullName,
      actor: adminActor.slice(0, 120),
      details: `Rejected application ${employee.applicationNumber}: ${cleanReason}`,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteEmployeeRecord(
  employee: EmployeeRecord,
  adminActor: string
): Promise<void> {
  const path = `employees/${employee.id}`;
  try {
    await deleteDoc(doc(db, 'employees', employee.id));
    await setDoc(doc(db, 'activity_logs', generateId('log')), {
      action: 'DELETED' satisfies ActivityAction,
      employeeId: employee.id,
      employeeCode: employee.employeeCode,
      employeeName: employee.fullName,
      actor: adminActor.slice(0, 120),
      details: `Removed employee record ${employee.employeeCode} (${employee.fullName}).`,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function syncAdminProfileLogin(params: {
  uid: string;
  username: string;
  email: string;
}): Promise<void> {
  try {
    await setDoc(
      doc(db, 'admin_users', params.uid),
      {
        username: params.username.slice(0, 64),
        email: params.email.slice(0, 120),
        role: 'super_admin',
        lastLoginAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    await setDoc(doc(db, 'activity_logs', generateId('log')), {
      action: 'ADMIN_LOGIN' satisfies ActivityAction,
      actor: params.username.slice(0, 120),
      details: 'Administrator authenticated to OSLCS Management Console.',
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    console.warn('Unable to sync admin login audit log:', error);
  }
}

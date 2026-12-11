export type EmployeeStatus = 'pending' | 'approved' | 'rejected';

export interface EmployeeRecord {
  id: string;
  applicationNumber: string;
  employeeCode: string;
  codeKey: string;
  fullName: string;
  designation: string;
  mobileNumber: string;
  photoDataUrl: string;
  status: EmployeeStatus;
  submittedAt: Date;
  updatedAt: Date;
  reviewedBy?: string;
  reviewedAt?: Date;
  rejectionReason?: string;
}

export type DownloadFormat = 'PNG' | 'PDF' | 'PRINT' | 'ZIP';
export type CardType = 'PREVIEW' | 'OFFICIAL';

export interface DownloadRecord {
  id: string;
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  format: DownloadFormat;
  cardType: CardType;
  actor: string;
  downloadedAt: Date;
}

export type ActivityAction =
  | 'REGISTERED'
  | 'APPROVED'
  | 'REJECTED'
  | 'DOWNLOADED'
  | 'DELETED'
  | 'ADMIN_LOGIN';

export interface ActivityLogRecord {
  id: string;
  action: ActivityAction;
  employeeId?: string;
  employeeCode?: string;
  employeeName?: string;
  actor: string;
  details: string;
  createdAt: Date;
}

export interface AdminSession {
  adminId: string;
  token: string;
  mode: 'server' | 'local';
}

import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  Activity,
  BarChart3,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  FolderArchive,
  History,
  IdCard,
  KeyRound,
  LogOut,
  Menu,
  Printer,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { auth, AUTHORIZED_ADMIN_EMAIL, googleAuthProvider } from '../lib/firebase';
import {
  approveEmployeeApplication,
  deleteEmployeeRecord,
  logCardDownload,
  rejectEmployeeApplication,
  submitEmployeeApplication,
  subscribeActivityLogs,
  subscribeDownloads,
  subscribeEmployees,
  syncAdminProfileLogin,
} from '../lib/firestoreService';
import {
  downloadApprovedCardsZip,
  downloadIdCardPdf,
  downloadIdCardPng,
  exportEmployeesSpreadsheet,
  renderIdCardDataUrl,
} from '../lib/idCardCanvas';
import { compressEmployeePhoto } from '../lib/imageUtils';
import type {
  ActivityLogRecord,
  AdminSession,
  DownloadRecord,
  EmployeeRecord,
} from '../types/oslcs';
import { AdminAnalytics } from './AdminAnalytics';
import { IdCardPreviewModal } from './IdCardPreviewModal';
import { OslcsLogo } from './OslcsLogo';

interface AdminDashboardProps {
  session: AdminSession;
  onLogout: () => void;
  onNavigate: (path: string) => void;
}

type AdminTab = 'employees' | 'create' | 'analytics' | 'downloads' | 'activity' | 'security';
type StatusFilter = 'all' | 'pending' | 'approved' | 'rejected';

const DESIGNATION_SUGGESTIONS = [
  'BRANCH MANAGER',
  'FIELD OFFICER',
  'CO-OPERATIVE INSPECTOR',
  'SENIOR ACCOUNTANT',
  'OFFICE ASSISTANT',
  'SUPERVISOR',
  'LABOUR COORDINATOR',
];

export function AdminDashboard({ session, onLogout, onNavigate }: AdminDashboardProps) {
  const [activeTab, setActiveTab] = useState<AdminTab>('employees');
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  // Firebase Auth state for Firestore Admin RBAC
  const [firebaseUser, setFirebaseUser] = useState<User | null>(auth.currentUser);
  const [authReady, setAuthReady] = useState(false);
  const [googleAuthBusy, setGoogleAuthBusy] = useState(false);
  const [googleAuthError, setGoogleAuthError] = useState<string | null>(null);

  // Live Firestore collections
  const [employees, setEmployees] = useState<EmployeeRecord[]>([]);
  const [downloads, setDownloads] = useState<DownloadRecord[]>([]);
  const [activityLogs, setActivityLogs] = useState<ActivityLogRecord[]>([]);
  const [dataLoading, setDataLoading] = useState(true);
  const [dataError, setDataError] = useState<string | null>(null);

  // Search & Filter states
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [dateFilter, setDateFilter] = useState('');

  // Modals & Action states
  const [detailEmployee, setDetailEmployee] = useState<EmployeeRecord | null>(null);
  const [previewEmployee, setPreviewEmployee] = useState<EmployeeRecord | null>(null);
  const [rejectTarget, setRejectTarget] = useState<EmployeeRecord | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<EmployeeRecord | null>(null);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);
  const [zipProgress, setZipProgress] = useState<{ done: number; total: number } | null>(null);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Change Password states
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordMsg, setPasswordMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  // Admin-Only Create & Generate ID Card states
  const createPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const [newFullName, setNewFullName] = useState('');
  const [newDesignation, setNewDesignation] = useState('');
  const [newMobileNumber, setNewMobileNumber] = useState('');
  const [newPhotoDataUrl, setNewPhotoDataUrl] = useState('');
  const [newPhotoFileName, setNewPhotoFileName] = useState('');
  const [newPhotoProcessing, setNewPhotoProcessing] = useState(false);
  const [creatingEmployee, setCreatingEmployee] = useState(false);
  const [createFormError, setCreateFormError] = useState<string | null>(null);
  const [createdEmployee, setCreatedEmployee] = useState<EmployeeRecord | null>(null);
  const [generatedCardUrl, setGeneratedCardUrl] = useState<string | null>(null);
  const [generatingCard, setGeneratingCard] = useState(false);
  const [createExportBusy, setCreateExportBusy] = useState<string | null>(null);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
    });
    return () => unsub();
  }, []);

  const isFirebaseAdminAuthorized = Boolean(
    firebaseUser &&
      firebaseUser.emailVerified &&
      firebaseUser.email === AUTHORIZED_ADMIN_EMAIL
  );

  useEffect(() => {
    if (!authReady || !isFirebaseAdminAuthorized) {
      setDataLoading(false);
      return;
    }

    setDataLoading(true);
    setDataError(null);

    const unsubEmployees = subscribeEmployees(
      (rows) => {
        setEmployees(rows);
        setDataLoading(false);
      },
      (err) => {
        setDataError(err.message);
        setDataLoading(false);
      }
    );

    const unsubDownloads = subscribeDownloads(
      (rows) => setDownloads(rows),
      (err) => console.error('Downloads listener error:', err)
    );

    const unsubLogs = subscribeActivityLogs(
      (rows) => setActivityLogs(rows),
      (err) => console.error('Activity logs listener error:', err)
    );

    return () => {
      unsubEmployees();
      unsubDownloads();
      unsubLogs();
    };
  }, [authReady, isFirebaseAdminAuthorized]);

  const showToast = (type: 'success' | 'error', text: string) => {
    setToast({ type, text });
    setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 4500);
  };

  const handleAuthorizeGoogleDb = async () => {
    setGoogleAuthError(null);
    setGoogleAuthBusy(true);
    try {
      const cred = await signInWithPopup(auth, googleAuthProvider);
      if (cred.user.email !== AUTHORIZED_ADMIN_EMAIL) {
        await signOut(auth);
        throw new Error(
          'Signed-in Google account is not authorized for OSLCS database access.'
        );
      }
      await syncAdminProfileLogin({
        uid: cred.user.uid,
        username: 'Swarup Kumar Rout (Add. Secretary)',
        email: cred.user.email,
      });
      showToast('success', 'Authorized Google database sync activated.');
    } catch (err) {
      setGoogleAuthError(err instanceof Error ? err.message : 'Google sign-in failed.');
    } finally {
      setGoogleAuthBusy(false);
    }
  };

  const adminActorLabel = 'Swarup Kumar Rout (Add. Secretary)';

  // Statistics calculations
  const stats = useMemo(() => {
    const totalApplications = employees.length;
    const approved = employees.filter((e) => e.status === 'approved').length;
    const pending = employees.filter((e) => e.status === 'pending').length;
    const rejected = employees.filter((e) => e.status === 'rejected').length;
    const totalDownloads = downloads.length;
    // Total ID cards generated: approved official issuances + recorded card generation/export events
    const uniqueCardEvents = new Set(downloads.map((d) => d.employeeId)).size;
    const totalCardsGenerated = Math.max(approved, uniqueCardEvents, totalDownloads);

    return {
      totalEmployees: approved,
      totalApplications,
      totalCardsGenerated,
      totalDownloads,
      pending,
      approved,
      rejected,
    };
  }, [employees, downloads]);

  const filteredEmployees = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return employees.filter((emp) => {
      if (statusFilter !== 'all' && emp.status !== statusFilter) return false;
      if (dateFilter) {
        const localDate = emp.submittedAt.toLocaleDateString('en-CA'); // YYYY-MM-DD
        if (localDate !== dateFilter) return false;
      }
      if (q) {
        const haystack = [
          emp.fullName,
          emp.employeeCode,
          emp.mobileNumber,
          emp.applicationNumber,
          emp.designation,
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [employees, searchQuery, statusFilter, dateFilter]);

  const approvedEmployees = useMemo(
    () => employees.filter((e) => e.status === 'approved'),
    [employees]
  );

  const handleApprove = async (emp: EmployeeRecord) => {
    setActionBusyId(emp.id);
    try {
      await approveEmployeeApplication(emp, adminActorLabel);
      showToast('success', `Approved ${emp.employeeCode} (${emp.fullName}).`);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Approval failed.');
    } finally {
      setActionBusyId(null);
    }
  };

  const handleRejectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectTarget) return;
    setActionBusyId(rejectTarget.id);
    try {
      await rejectEmployeeApplication(rejectTarget, rejectReason, adminActorLabel);
      showToast('success', `Rejected application ${rejectTarget.applicationNumber}.`);
      setRejectTarget(null);
      setRejectReason('');
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Rejection failed.');
    } finally {
      setActionBusyId(null);
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget) return;
    setActionBusyId(deleteTarget.id);
    try {
      await deleteEmployeeRecord(deleteTarget, adminActorLabel);
      showToast('success', `Deleted record ${deleteTarget.employeeCode}.`);
      setDeleteTarget(null);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Delete failed.');
    } finally {
      setActionBusyId(null);
    }
  };

  const handleIndividualDownload = async (emp: EmployeeRecord, format: 'PNG' | 'PDF') => {
    const isOfficial = emp.status === 'approved';
    setActionBusyId(emp.id);
    try {
      if (format === 'PNG') {
        await downloadIdCardPng(emp, { watermark: !isOfficial });
      } else {
        await downloadIdCardPdf(emp, { watermark: !isOfficial });
      }
      await logCardDownload({
        employeeId: emp.id,
        employeeCode: emp.employeeCode,
        employeeName: emp.fullName,
        format,
        cardType: isOfficial ? 'OFFICIAL' : 'PREVIEW',
        actor: adminActorLabel,
      });
      showToast('success', `Downloaded ${format} for ${emp.employeeCode}.`);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setActionBusyId(null);
    }
  };

  const handleBatchZip = async () => {
    if (approvedEmployees.length === 0) {
      showToast('error', 'No approved employee ID cards available for ZIP export.');
      return;
    }
    setZipProgress({ done: 0, total: approvedEmployees.length });
    try {
      await downloadApprovedCardsZip(approvedEmployees, (done, total) => {
        setZipProgress({ done, total });
      });
      await logCardDownload({
        employeeId: 'BATCH_APPROVED',
        employeeCode: `${approvedEmployees.length}_CARDS`,
        employeeName: 'All Approved Employees',
        format: 'ZIP',
        cardType: 'OFFICIAL',
        actor: adminActorLabel,
      });
      showToast('success', `Downloaded ZIP archive with ${approvedEmployees.length} official cards.`);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'ZIP export failed.');
    } finally {
      setZipProgress(null);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordMsg(null);
    if (newPassword !== confirmNewPassword) {
      setPasswordMsg({ type: 'error', text: 'New passwords do not match.' });
      return;
    }
    setPasswordBusy(true);
    try {
      const resp = await fetch('/api/admin/change-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.token}`,
        },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = (await resp.json()) as { ok?: boolean; error?: string };
      if (!resp.ok) {
        throw new Error(data.error || 'Failed to update password.');
      }
      setPasswordMsg({ type: 'success', text: 'Administrator password updated securely.' });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
    } catch (err) {
      setPasswordMsg({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to change password.',
      });
    } finally {
      setPasswordBusy(false);
    }
  };

  const handleNewPhotoSelected = async (file: File | undefined) => {
    if (!file) return;
    setCreateFormError(null);
    setNewPhotoProcessing(true);
    try {
      const compressed = await compressEmployeePhoto(file);
      setNewPhotoDataUrl(compressed);
      setNewPhotoFileName(file.name);
    } catch (err) {
      setCreateFormError(err instanceof Error ? err.message : 'Unable to process photograph.');
    } finally {
      setNewPhotoProcessing(false);
    }
  };

  const handleAdminCreateEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creatingEmployee || newPhotoProcessing) return;
    setCreateFormError(null);

    const trimmedName = newFullName.trim();
    const trimmedDesig = newDesignation.trim();
    const trimmedMobile = newMobileNumber.trim();

    if (trimmedName.length < 2 || trimmedName.length > 80) {
      setCreateFormError('Please enter Full Name (2 to 80 characters).');
      return;
    }
    if (trimmedDesig.length < 2 || trimmedDesig.length > 80) {
      setCreateFormError('Please enter official Designation (2 to 80 characters).');
      return;
    }
    if (!/^[6-9][0-9]{9}$/.test(trimmedMobile)) {
      setCreateFormError('Please enter a valid 10-digit Indian mobile number starting with 6–9.');
      return;
    }
    if (!newPhotoDataUrl) {
      setCreateFormError('Please upload an employee photograph before creating the record.');
      return;
    }

    setCreatingEmployee(true);
    try {
      const record = await submitEmployeeApplication({
        fullName: trimmedName,
        designation: trimmedDesig,
        mobileNumber: trimmedMobile,
        photoDataUrl: newPhotoDataUrl,
        actor: adminActorLabel,
      });
      setCreatedEmployee(record);
      setGeneratedCardUrl(null);
      showToast('success', `Issued unique code ${record.employeeCode} for ${record.fullName}.`);
    } catch (err) {
      let msg = 'Unable to save employee record. Please try again.';
      if (err instanceof Error) {
        try {
          const parsed = JSON.parse(err.message) as { error?: string };
          msg = parsed.error || err.message;
        } catch {
          msg = err.message;
        }
      }
      setCreateFormError(msg);
    } finally {
      setCreatingEmployee(false);
    }
  };

  const handleAdminGenerateCard = async () => {
    if (!createdEmployee) return;
    setGeneratingCard(true);
    setCreateFormError(null);
    try {
      const url = await renderIdCardDataUrl(createdEmployee, { watermark: false });
      setGeneratedCardUrl(url);
    } catch (err) {
      setCreateFormError(err instanceof Error ? err.message : 'Failed to generate ID card.');
    } finally {
      setGeneratingCard(false);
    }
  };

  const handleCreatedCardExport = async (format: 'PNG' | 'PDF' | 'PRINT') => {
    if (!createdEmployee) return;
    setCreateExportBusy(format);
    try {
      if (format === 'PNG') {
        await downloadIdCardPng(createdEmployee, { watermark: false });
      } else if (format === 'PDF') {
        await downloadIdCardPdf(createdEmployee, { watermark: false });
      } else {
        setTimeout(() => window.print(), 120);
      }
      await logCardDownload({
        employeeId: createdEmployee.id,
        employeeCode: createdEmployee.employeeCode,
        employeeName: createdEmployee.fullName,
        format,
        cardType: 'OFFICIAL',
        actor: adminActorLabel,
      });
    } finally {
      setCreateExportBusy(null);
    }
  };

  const handleResetCreateForm = () => {
    setNewFullName('');
    setNewDesignation('');
    setNewMobileNumber('');
    setNewPhotoDataUrl('');
    setNewPhotoFileName('');
    setCreatedEmployee(null);
    setGeneratedCardUrl(null);
    setCreateFormError(null);
  };

  const handleSecureLogout = async () => {
    try {
      await fetch('/api/admin/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.token}` },
      });
    } catch {
      // Ignore network errors during logout cleanup
    }
    onLogout();
    onNavigate('/admin/login');
  };

  const navItems: Array<{ id: AdminTab; label: string; icon: typeof Users }> = [
    { id: 'employees', label: 'Employees & Cards', icon: Users },
    { id: 'create', label: 'Create ID Card', icon: UserPlus },
    { id: 'analytics', label: 'Analytics Reports', icon: BarChart3 },
    { id: 'downloads', label: 'Download History', icon: History },
    { id: 'activity', label: 'Activity Log', icon: Activity },
    { id: 'security', label: 'Security & Deploy', icon: KeyRound },
  ];

  const activeLabel = navItems.find((n) => n.id === activeTab)?.label || 'Dashboard';

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex w-64 bg-white border-r border-slate-200 flex-col justify-between shrink-0">
        <div>
          <div className="h-16 px-5 border-b border-slate-200 flex items-center gap-2.5">
            <OslcsLogo size={32} />
            <span className="font-bold text-sm text-slate-900 tracking-tight truncate">
              Odisha State Labour Co-operative Society
            </span>
          </div>

          <nav className="p-3 space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                    isActive
                      ? 'bg-[#5B047B] text-white'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="p-4 border-t border-slate-200 space-y-3">
          <div className="text-xs">
            <p className="font-semibold text-slate-900 truncate">Swarup Kumar Rout</p>
            <p className="text-slate-500 truncate">Add. Secretary</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="flex-1 px-3 py-2 text-xs font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors"
            >
              Public Site
            </button>
            <button
              type="button"
              onClick={handleSecureLogout}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-red-700 border border-red-200 hover:bg-red-50 rounded-lg transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              Logout
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Sidebar Drawer */}
      {mobileSidebarOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/50"
            onClick={() => setMobileSidebarOpen(false)}
          />
          <div className="relative w-72 max-w-[85vw] bg-white h-full border-r border-slate-200 flex flex-col justify-between p-4">
            <div>
              <div className="flex items-center justify-between pb-4 border-b border-slate-200">
                <span className="font-bold text-slate-900">OSLCS Admin</span>
                <button
                  type="button"
                  onClick={() => setMobileSidebarOpen(false)}
                  className="p-1.5 text-slate-500 hover:text-slate-900"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <nav className="mt-4 space-y-1">
                {navItems.map((item) => {
                  const Icon = item.icon;
                  const isActive = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setActiveTab(item.id);
                        setMobileSidebarOpen(false);
                      }}
                      className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-sm font-medium rounded-lg ${
                        isActive ? 'bg-[#5B047B] text-white' : 'text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </nav>
            </div>
            <button
              type="button"
              onClick={handleSecureLogout}
              className="w-full py-2.5 text-sm font-semibold text-red-700 border border-red-200 rounded-lg"
            >
              Logout Securely
            </button>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-16 bg-white border-b border-slate-200 px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 text-slate-600 hover:bg-slate-100 rounded-lg"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-sm text-slate-500 truncate">
              <span>OSLCS Admin</span>
              <span className="mx-2">/</span>
              <span className="font-semibold text-slate-900">{activeLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('create')}
              disabled={!isFirebaseAdminAuthorized}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#C8102E] hover:bg-[#A50D25] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
            >
              <UserPlus className="w-3.5 h-3.5" />
              Create ID Card
            </button>
            <button
              type="button"
              onClick={handleBatchZip}
              disabled={!isFirebaseAdminAuthorized || zipProgress !== null || approvedEmployees.length === 0}
              className="hidden sm:inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-white bg-[#5B047B] hover:bg-[#490363] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
            >
              <FolderArchive className="w-3.5 h-3.5" />
              {zipProgress
                ? `Zipping ${zipProgress.done}/${zipProgress.total}...`
                : `Download Approved ZIP (${approvedEmployees.length})`}
            </button>
            <button
              type="button"
              onClick={handleSecureLogout}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              Logout
            </button>
          </div>
        </header>

        <main className="flex-1 p-6 max-w-[1400px] w-full mx-auto space-y-6">
          {toast && (
            <div
              role="status"
              className={`p-3.5 rounded-lg border text-sm flex items-center justify-between gap-3 ${
                toast.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-red-50 border-red-200 text-red-900'
              }`}
            >
              <span>{toast.text}</span>
              <button
                type="button"
                onClick={() => setToast(null)}
                className="text-xs font-semibold opacity-70 hover:opacity-100"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Gate Firestore listeners behind verified Firebase Admin identity */}
          {authReady && !isFirebaseAdminAuthorized ? (
            <div className="bg-white border border-slate-200 rounded-xl p-8 max-w-2xl mx-auto my-8 space-y-5">
              <div className="flex items-start gap-4">
                <div className="w-11 h-11 rounded-lg bg-[#C8102E]/10 text-[#C8102E] flex items-center justify-center shrink-0">
                  <ShieldAlert className="w-6 h-6" />
                </div>
                <div>
                  <h2 className="text-lg font-bold text-slate-900">
                    Authorize Live Database Access
                  </h2>
                  <p className="mt-1 text-sm text-slate-600 leading-relaxed">
                    Employee records, mobile numbers, and photographs are protected by zero-trust
                    Firestore security rules. Sign in with the authorized OSLCS Google account for{' '}
                    <span className="font-semibold text-slate-900">Swarup Kumar Rout</span> (Add.
                    Secretary) to decrypt and manage applications.
                  </p>
                </div>
              </div>

              {googleAuthError && (
                <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                  {googleAuthError}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={googleAuthBusy}
                  onClick={handleAuthorizeGoogleDb}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#C8102E] hover:bg-[#A50D25] disabled:opacity-50 rounded-lg transition-colors"
                >
                  <ShieldCheck className="w-4 h-4" />
                  {googleAuthBusy ? 'Authorizing...' : 'Authorize with Google Admin Account'}
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('security')}
                  className="px-4 py-2.5 text-sm font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors"
                >
                  Manage Password &amp; Deployment
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* 7 KPI Statistics Strip */}
              <section aria-label="Dashboard Statistics" className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-7 gap-3">
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <p className="text-xs font-medium text-slate-500">Total Employees</p>
                  <p className="mt-1.5 text-2xl font-bold text-slate-900 font-mono-tabular">
                    {stats.totalEmployees}
                  </p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <p className="text-xs font-medium text-slate-500">Total Applications</p>
                  <p className="mt-1.5 text-2xl font-bold text-slate-900 font-mono-tabular">
                    {stats.totalApplications}
                  </p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <p className="text-xs font-medium text-slate-500">ID Cards Generated</p>
                  <p className="mt-1.5 text-2xl font-bold text-[#5B047B] font-mono-tabular">
                    {stats.totalCardsGenerated}
                  </p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <p className="text-xs font-medium text-slate-500">Total Downloads</p>
                  <p className="mt-1.5 text-2xl font-bold text-slate-900 font-mono-tabular">
                    {stats.totalDownloads}
                  </p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <p className="text-xs font-medium text-amber-700">Pending</p>
                  <p className="mt-1.5 text-2xl font-bold text-amber-700 font-mono-tabular">
                    {stats.pending}
                  </p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <p className="text-xs font-medium text-emerald-700">Approved</p>
                  <p className="mt-1.5 text-2xl font-bold text-emerald-700 font-mono-tabular">
                    {stats.approved}
                  </p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <p className="text-xs font-medium text-red-700">Rejected</p>
                  <p className="mt-1.5 text-2xl font-bold text-red-700 font-mono-tabular">
                    {stats.rejected}
                  </p>
                </div>
              </section>

              {dataError && (
                <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-sm text-red-800">
                  Database Error: {dataError}
                </div>
              )}

              {/* Tab 1: Employees Management */}
              {activeTab === 'employees' && (
                <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  {/* Toolbar */}
                  <div className="p-5 border-b border-slate-200 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
                    <div className="flex flex-wrap items-center gap-3 flex-1">
                      <div className="relative flex-1 min-w-[240px] max-w-md">
                        <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          placeholder="Search by name, employee code, or mobile..."
                          className="w-full pl-10 pr-4 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#5B047B]/30"
                        />
                      </div>

                      <input
                        type="date"
                        aria-label="Filter by registration date"
                        value={dateFilter}
                        onChange={(e) => setDateFilter(e.target.value)}
                        className="px-3 py-2 text-sm font-mono-tabular bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#5B047B]/30"
                      />
                      {dateFilter && (
                        <button
                          type="button"
                          onClick={() => setDateFilter('')}
                          className="text-xs font-medium text-slate-600 hover:text-slate-900"
                        >
                          Clear Date
                        </button>
                      )}

                      <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                        {(['all', 'pending', 'approved', 'rejected'] as StatusFilter[]).map((st) => (
                          <button
                            key={st}
                            type="button"
                            onClick={() => setStatusFilter(st)}
                            className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize transition-colors whitespace-nowrap ${
                              statusFilter === st
                                ? 'bg-white text-slate-900 shadow-xs'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            {st}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setActiveTab('create')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#C8102E] hover:bg-[#A50D25] rounded-lg transition-colors whitespace-nowrap"
                      >
                        <UserPlus className="w-3.5 h-3.5" />
                        New ID Card
                      </button>
                      <button
                        type="button"
                        disabled={filteredEmployees.length === 0}
                        onClick={() => exportEmployeesSpreadsheet(filteredEmployees, 'xlsx')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
                        Export Excel
                      </button>
                      <button
                        type="button"
                        disabled={filteredEmployees.length === 0}
                        onClick={() => exportEmployeesSpreadsheet(filteredEmployees, 'csv')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Export CSV
                      </button>
                      <button
                        type="button"
                        onClick={handleBatchZip}
                        disabled={zipProgress !== null || approvedEmployees.length === 0}
                        className="sm:hidden inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#5B047B] disabled:opacity-50 rounded-lg whitespace-nowrap"
                      >
                        <FolderArchive className="w-3.5 h-3.5" />
                        Approved ZIP ({approvedEmployees.length})
                      </button>
                    </div>
                  </div>

                  {/* Table */}
                  {dataLoading ? (
                    <div className="p-12 text-center text-sm text-slate-500">
                      Loading employee registry...
                    </div>
                  ) : filteredEmployees.length === 0 ? (
                    <div className="p-12 text-center space-y-3">
                      <p className="text-sm font-semibold text-slate-900">
                        No matching employee records found
                      </p>
                      <p className="text-xs text-slate-500">
                        {employees.length === 0
                          ? 'Click Create ID Card to register the first employee and issue an official card.'
                          : 'Try adjusting your search query, status tab, or registration date filter.'}
                      </p>
                      {employees.length === 0 && (
                        <button
                          type="button"
                          onClick={() => setActiveTab('create')}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#C8102E] hover:bg-[#A50D25] rounded-lg transition-colors"
                        >
                          <UserPlus className="w-3.5 h-3.5" />
                          Create First ID Card
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                            <th className="py-3 px-4">Photo</th>
                            <th className="py-3 px-4">Employee Code</th>
                            <th className="py-3 px-4">Employee Name</th>
                            <th className="py-3 px-4">Designation</th>
                            <th className="py-3 px-4">Mobile Number</th>
                            <th className="py-3 px-4">Registration Date</th>
                            <th className="py-3 px-4">Status</th>
                            <th className="py-3 px-4 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200 text-sm">
                          {filteredEmployees.map((emp) => {
                            const isBusy = actionBusyId === emp.id;
                            return (
                              <tr key={emp.id} className="hover:bg-slate-50/70 transition-colors">
                                <td className="py-3 px-4">
                                  <img
                                    src={emp.photoDataUrl}
                                    alt={emp.fullName}
                                    className="w-10 h-12 object-cover rounded-md border border-slate-200"
                                  />
                                </td>
                                <td className="py-3 px-4 font-mono-tabular font-semibold text-[#5B047B] whitespace-nowrap">
                                  {emp.employeeCode}
                                </td>
                                <td className="py-3 px-4">
                                  <p className="font-semibold text-slate-900">{emp.fullName}</p>
                                  <p className="text-xs text-slate-500 font-mono-tabular">
                                    {emp.applicationNumber}
                                  </p>
                                </td>
                                <td className="py-3 px-4 text-slate-700">{emp.designation}</td>
                                <td className="py-3 px-4 font-mono-tabular text-slate-700 whitespace-nowrap">
                                  {emp.mobileNumber}
                                </td>
                                <td className="py-3 px-4 font-mono-tabular text-xs text-slate-600 whitespace-nowrap">
                                  {emp.submittedAt.toLocaleString('en-IN', {
                                    day: '2-digit',
                                    month: 'short',
                                    year: 'numeric',
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })}
                                </td>
                                <td className="py-3 px-4 whitespace-nowrap">
                                  {emp.status === 'approved' ? (
                                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                                      <CheckCircle2 className="w-3.5 h-3.5" />
                                      Approved
                                    </span>
                                  ) : emp.status === 'rejected' ? (
                                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-700">
                                      <XCircle className="w-3.5 h-3.5" />
                                      Rejected
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700">
                                      <Clock className="w-3.5 h-3.5" />
                                      Pending
                                    </span>
                                  )}
                                </td>
                                <td className="py-3 px-4">
                                  <div className="flex items-center justify-end gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => setDetailEmployee(emp)}
                                      title="View Employee Details"
                                      className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md"
                                    >
                                      <Eye className="w-4 h-4" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setPreviewEmployee(emp)}
                                      title="Preview ID Card"
                                      className="p-1.5 text-[#5B047B] hover:bg-[#5B047B]/10 rounded-md"
                                    >
                                      <IdCard className="w-4 h-4" />
                                    </button>
                                    {emp.status !== 'approved' && (
                                      <button
                                        type="button"
                                        disabled={isBusy}
                                        onClick={() => handleApprove(emp)}
                                        title="Approve Application"
                                        className="px-2.5 py-1 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 disabled:opacity-50 rounded-md whitespace-nowrap"
                                      >
                                        Approve
                                      </button>
                                    )}
                                    {emp.status !== 'rejected' && (
                                      <button
                                        type="button"
                                        disabled={isBusy}
                                        onClick={() => {
                                          setRejectTarget(emp);
                                          setRejectReason('');
                                        }}
                                        title="Reject Application"
                                        className="px-2.5 py-1 text-xs font-semibold text-red-800 bg-red-50 border border-red-200 hover:bg-red-100 disabled:opacity-50 rounded-md whitespace-nowrap"
                                      >
                                        Reject
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => handleIndividualDownload(emp, 'PNG')}
                                      title="Download PNG ID Card"
                                      className="p-1.5 text-slate-600 hover:text-[#5B047B] hover:bg-slate-100 rounded-md"
                                    >
                                      <Download className="w-4 h-4" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => handleIndividualDownload(emp, 'PDF')}
                                      title="Download PDF ID Card"
                                      className="p-1.5 text-slate-600 hover:text-[#C8102E] hover:bg-slate-100 rounded-md"
                                    >
                                      <FileText className="w-4 h-4" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => setDeleteTarget(emp)}
                                      title="Delete Record"
                                      className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded-md"
                                    >
                                      <Trash2 className="w-4 h-4" />
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              )}

              {/* Tab 1b: Admin-Only Create & Generate ID Card Studio */}
              {activeTab === 'create' && (
                <section className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-5">
                    <div>
                      <p className="text-xs font-semibold text-[#5B047B]">
                        Admin-Only ID Card Issuance Engine
                      </p>
                      <h2 className="mt-1 text-xl font-bold text-slate-900">
                        Create Employee Record &amp; Generate ID Card
                      </h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveTab('employees')}
                      className="px-3.5 py-2 text-xs font-semibold text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg self-start sm:self-auto"
                    >
                      Back to Employee List
                    </button>
                  </div>

                  {createFormError && (
                    <div
                      role="alert"
                      className="p-4 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800"
                    >
                      {createFormError}
                    </div>
                  )}

                  {!createdEmployee ? (
                    <form
                      onSubmit={handleAdminCreateEmployee}
                      className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start"
                    >
                      <div className="lg:col-span-7 space-y-5">
                        <div>
                          <label
                            htmlFor="admin-emp-fullname"
                            className="block text-sm font-semibold text-slate-900 mb-2"
                          >
                            Full Name <span className="text-[#C8102E]">*</span>
                          </label>
                          <input
                            id="admin-emp-fullname"
                            type="text"
                            required
                            maxLength={80}
                            value={newFullName}
                            onChange={(e) => setNewFullName(e.target.value)}
                            placeholder="e.g. R. K. Mohanty"
                            className="w-full px-4 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#5B047B]/30 focus:border-[#5B047B]"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor="admin-emp-designation"
                            className="block text-sm font-semibold text-slate-900 mb-2"
                          >
                            Designation <span className="text-[#C8102E]">*</span>
                          </label>
                          <input
                            id="admin-emp-designation"
                            type="text"
                            required
                            maxLength={80}
                            value={newDesignation}
                            onChange={(e) => setNewDesignation(e.target.value)}
                            placeholder="e.g. Branch Manager"
                            className="w-full px-4 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#5B047B]/30 focus:border-[#5B047B]"
                          />
                          <div className="mt-2.5 flex flex-wrap gap-1.5">
                            {DESIGNATION_SUGGESTIONS.map((role) => (
                              <button
                                key={role}
                                type="button"
                                onClick={() => setNewDesignation(role)}
                                className={`px-2.5 py-1 text-xs rounded-md border transition-colors ${
                                  newDesignation.toUpperCase() === role
                                    ? 'bg-[#5B047B] text-white border-[#5B047B]'
                                    : 'bg-slate-50 text-slate-600 border-slate-200 hover:border-slate-300'
                                }`}
                              >
                                {role}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div>
                          <label
                            htmlFor="admin-emp-mobile"
                            className="block text-sm font-semibold text-slate-900 mb-2"
                          >
                            Mobile Number <span className="text-[#C8102E]">*</span>
                          </label>
                          <input
                            id="admin-emp-mobile"
                            type="tel"
                            required
                            inputMode="numeric"
                            maxLength={10}
                            value={newMobileNumber}
                            onChange={(e) =>
                              setNewMobileNumber(e.target.value.replace(/\D/g, '').slice(0, 10))
                            }
                            placeholder="10-digit mobile number"
                            className="w-full px-4 py-2.5 text-sm font-mono-tabular text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#5B047B]/30 focus:border-[#5B047B]"
                          />
                        </div>

                        <div className="pt-2 flex flex-wrap items-center justify-between gap-4 border-t border-slate-100">
                          <p className="text-xs text-slate-500">
                            Automatically assigns the next unique sequential code starting from
                            OSLCS2024/10107.
                          </p>
                          <button
                            type="submit"
                            disabled={creatingEmployee || newPhotoProcessing}
                            className="px-6 py-3 text-sm font-semibold text-white bg-[#C8102E] hover:bg-[#A50D25] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
                          >
                            {creatingEmployee ? 'Issuing Employee ID...' : 'PUBLISH DETAILS'}
                          </button>
                        </div>
                      </div>

                      <div className="lg:col-span-5 bg-slate-50 border border-slate-200 rounded-xl p-6 space-y-4">
                        <div>
                          <h3 className="text-sm font-semibold text-slate-900">
                            Upload Photograph <span className="text-[#C8102E]">*</span>
                          </h3>
                          <p className="text-xs text-slate-500 mt-1">
                            Clear portrait photo (JPG, PNG, or WebP) framed automatically into the
                            card hexagon.
                          </p>
                        </div>

                        <input
                          ref={createPhotoInputRef}
                          type="file"
                          accept="image/jpeg,image/jpg,image/png,image/webp"
                          onChange={(e) => handleNewPhotoSelected(e.target.files?.[0])}
                          className="hidden"
                        />

                        <div
                          onClick={() => createPhotoInputRef.current?.click()}
                          onDragOver={(e) => e.preventDefault()}
                          onDrop={(e) => {
                            e.preventDefault();
                            handleNewPhotoSelected(e.dataTransfer.files?.[0]);
                          }}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              createPhotoInputRef.current?.click();
                            }
                          }}
                          className="cursor-pointer bg-white border border-dashed border-slate-300 hover:border-[#5B047B] rounded-xl p-6 flex flex-col items-center justify-center text-center transition-colors min-h-[250px]"
                        >
                          {newPhotoProcessing ? (
                            <p className="text-sm text-slate-600">Optimizing photograph...</p>
                          ) : newPhotoDataUrl ? (
                            <div className="space-y-3 flex flex-col items-center">
                              <img
                                src={newPhotoDataUrl}
                                alt="Uploaded employee preview"
                                className="w-36 h-44 object-cover rounded-lg border border-slate-200"
                              />
                              <p className="text-xs text-slate-600 truncate max-w-[220px]">
                                {newPhotoFileName || 'Photograph ready'}
                              </p>
                              <span className="text-xs font-semibold text-[#5B047B]">
                                Click to replace photograph
                              </span>
                            </div>
                          ) : (
                            <div className="space-y-3 flex flex-col items-center">
                              <div className="w-12 h-12 rounded-lg bg-[#5B047B]/10 text-[#5B047B] flex items-center justify-center">
                                <Upload className="w-5 h-5" />
                              </div>
                              <div>
                                <p className="text-sm font-semibold text-slate-900">
                                  Select or drop photograph
                                </p>
                                <p className="text-xs text-slate-500 mt-1">
                                  Maximum file size 10 MB
                                </p>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    </form>
                  ) : (
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
                      <div className="lg:col-span-6 space-y-6">
                        <div className="flex items-start gap-3">
                          <CheckCircle2 className="w-6 h-6 text-emerald-700 shrink-0 mt-0.5" />
                          <div>
                            <h3 className="text-lg font-bold text-slate-900">
                              Employee Record Created &amp; Approved
                            </h3>
                            <p className="text-sm text-slate-600 mt-1">
                              Click <strong>ID CARD GENERATE</strong> to compose and export the
                              official Odisha State Labour Co-operative Society ID card.
                            </p>
                          </div>
                        </div>

                        <div className="bg-slate-50 border border-slate-200 rounded-lg p-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div>
                            <p className="text-xs font-medium text-slate-500">Generated Employee Code</p>
                            <p className="mt-1 text-xl font-bold font-mono-tabular text-[#5B047B]">
                              {createdEmployee.employeeCode}
                            </p>
                          </div>
                          <div>
                            <p className="text-xs font-medium text-slate-500">Application Number</p>
                            <p className="mt-1 text-base font-semibold font-mono-tabular text-slate-900">
                              {createdEmployee.applicationNumber}
                            </p>
                          </div>
                          <div>
                            <p className="text-xs font-medium text-slate-500">Submitted At</p>
                            <p className="mt-1 text-xs font-mono-tabular text-slate-700">
                              {createdEmployee.submittedAt.toLocaleString('en-IN')}
                            </p>
                          </div>
                          <div>
                            <p className="text-xs font-medium text-slate-500">Issuance Status</p>
                            <p className="mt-1 text-xs font-semibold text-emerald-700">
                              Official Card Ready
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-4 pt-2">
                          <img
                            src={createdEmployee.photoDataUrl}
                            alt={createdEmployee.fullName}
                            className="w-20 h-24 object-cover rounded-lg border border-slate-200 shrink-0"
                          />
                          <div className="min-w-0 space-y-1">
                            <p className="text-base font-bold text-slate-900 truncate">
                              {createdEmployee.fullName}
                            </p>
                            <p className="text-sm font-semibold text-[#5B047B] truncate">
                              {createdEmployee.designation}
                            </p>
                            <p className="text-sm font-mono-tabular text-slate-700">
                              Mob: {createdEmployee.mobileNumber}
                            </p>
                          </div>
                        </div>

                        <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center gap-3">
                          <button
                            type="button"
                            disabled={generatingCard}
                            onClick={handleAdminGenerateCard}
                            className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-[#C8102E] hover:bg-[#A50D25] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
                          >
                            <IdCard className="w-4 h-4" />
                            {generatingCard ? 'Generating Card...' : 'ID CARD GENERATE'}
                          </button>
                          <button
                            type="button"
                            onClick={handleResetCreateForm}
                            className="inline-flex items-center gap-2 px-4 py-3 text-sm font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
                          >
                            <RotateCcw className="w-4 h-4" />
                            Create Next ID Card
                          </button>
                        </div>
                      </div>

                      <div className="lg:col-span-6 bg-slate-50 border border-slate-200 rounded-xl p-6 sm:p-8 flex flex-col items-center justify-center min-h-[420px]">
                        {!generatedCardUrl ? (
                          <div className="text-center max-w-sm space-y-3">
                            <div className="w-12 h-12 mx-auto rounded-lg bg-[#5B047B]/10 text-[#5B047B] flex items-center justify-center">
                              <IdCard className="w-6 h-6" />
                            </div>
                            <h4 className="text-base font-semibold text-slate-900">
                              Ready to Render Official ID Card
                            </h4>
                            <p className="text-sm text-slate-600">
                              Click <strong>ID CARD GENERATE</strong> to render the employee photo
                              and details onto the official OSLCS template.
                            </p>
                          </div>
                        ) : (
                          <div className="w-full flex flex-col items-center space-y-5">
                            <img
                              src={generatedCardUrl}
                              alt={`Official OSLCS ID Card for ${createdEmployee.fullName}`}
                              className="max-h-[440px] w-auto rounded-md border border-slate-300 shadow-sm"
                            />
                            {!previewEmployee && (
                              <div id="oslcs-print-root" className="hidden">
                                <img
                                  src={generatedCardUrl}
                                  alt={`Print OSLCS ID Card for ${createdEmployee.fullName}`}
                                />
                              </div>
                            )}

                            <div className="flex flex-wrap items-center justify-center gap-2.5">
                              <button
                                type="button"
                                onClick={() => setPreviewEmployee(createdEmployee)}
                                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                Preview ID Card
                              </button>
                              <button
                                type="button"
                                disabled={createExportBusy !== null}
                                onClick={() => handleCreatedCardExport('PNG')}
                                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#5B047B] hover:bg-[#490363] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
                              >
                                <Download className="w-3.5 h-3.5" />
                                Download PNG
                              </button>
                              <button
                                type="button"
                                disabled={createExportBusy !== null}
                                onClick={() => handleCreatedCardExport('PDF')}
                                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#C8102E] hover:bg-[#A50D25] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
                              >
                                <FileText className="w-3.5 h-3.5" />
                                Download PDF
                              </button>
                              <button
                                type="button"
                                disabled={createExportBusy !== null}
                                onClick={() => handleCreatedCardExport('PRINT')}
                                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
                              >
                                <Printer className="w-3.5 h-3.5" />
                                Print ID Card
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </section>
              )}

              {/* Tab 2: Analytics */}
              {activeTab === 'analytics' && (
                <AdminAnalytics employees={employees} downloads={downloads} />
              )}

              {/* Tab 3: Download History */}
              {activeTab === 'downloads' && (
                <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="p-5 border-b border-slate-200 flex items-center justify-between">
                    <div>
                      <h2 className="text-base font-bold text-slate-900">Download History</h2>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Audit log of every PNG, PDF, Print, and Batch ZIP ID card export
                      </p>
                    </div>
                    <span className="text-xs font-mono-tabular font-semibold text-slate-700">
                      {downloads.length} records
                    </span>
                  </div>
                  {downloads.length === 0 ? (
                    <div className="p-12 text-center text-sm text-slate-500">
                      No ID card downloads recorded yet.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                            <th className="py-3 px-4">Timestamp</th>
                            <th className="py-3 px-4">Employee Code</th>
                            <th className="py-3 px-4">Employee Name</th>
                            <th className="py-3 px-4">Format</th>
                            <th className="py-3 px-4">Card Tier</th>
                            <th className="py-3 px-4">Downloaded By</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200 text-sm">
                          {downloads.map((dl) => (
                            <tr key={dl.id} className="hover:bg-slate-50/60">
                              <td className="py-3 px-4 font-mono-tabular text-xs text-slate-600 whitespace-nowrap">
                                {dl.downloadedAt.toLocaleString('en-IN')}
                              </td>
                              <td className="py-3 px-4 font-mono-tabular font-semibold text-[#5B047B]">
                                {dl.employeeCode}
                              </td>
                              <td className="py-3 px-4 font-medium text-slate-900">
                                {dl.employeeName}
                              </td>
                              <td className="py-3 px-4 font-mono-tabular text-xs font-semibold text-slate-800">
                                {dl.format}
                              </td>
                              <td className="py-3 px-4 text-xs font-medium">
                                <span
                                  className={
                                    dl.cardType === 'OFFICIAL'
                                      ? 'text-emerald-700'
                                      : 'text-amber-700'
                                  }
                                >
                                  {dl.cardType}
                                </span>
                              </td>
                              <td className="py-3 px-4 text-xs text-slate-600">{dl.actor}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              )}

              {/* Tab 4: Activity Log */}
              {activeTab === 'activity' && (
                <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="p-5 border-b border-slate-200 flex items-center justify-between">
                    <div>
                      <h2 className="text-base font-bold text-slate-900">
                        Registration &amp; Approval Activity Log
                      </h2>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Tracks registrations, approvals, rejections, downloads, and deletions
                      </p>
                    </div>
                    <span className="text-xs font-mono-tabular font-semibold text-slate-700">
                      {activityLogs.length} events
                    </span>
                  </div>
                  {activityLogs.length === 0 ? (
                    <div className="p-12 text-center text-sm text-slate-500">
                      No activity recorded yet.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-200">
                      {activityLogs.map((log) => (
                        <div
                          key={log.id}
                          className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-slate-50/60"
                        >
                          <div className="space-y-0.5">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <span
                                className={`font-bold ${
                                  log.action === 'APPROVED'
                                    ? 'text-emerald-700'
                                    : log.action === 'REJECTED' || log.action === 'DELETED'
                                      ? 'text-red-700'
                                      : log.action === 'DOWNLOADED'
                                        ? 'text-[#5B047B]'
                                        : 'text-slate-900'
                                }`}
                              >
                                {log.action}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="font-medium text-slate-800">{log.actor}</span>
                              {log.employeeCode && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono-tabular text-slate-600">
                                    {log.employeeCode}
                                  </span>
                                </>
                              )}
                            </div>
                            <p className="text-sm text-slate-700">{log.details}</p>
                          </div>
                          <span className="text-xs font-mono-tabular text-slate-500 whitespace-nowrap shrink-0">
                            {log.createdAt.toLocaleString('en-IN')}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )}
            </>
          )}

          {/* Tab 5: Security & Deployment Instructions (Accessible once logged in) */}
          {activeTab === 'security' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
                <div>
                  <h2 className="text-base font-bold text-slate-900">Change Admin Password</h2>
                  <p className="text-xs text-slate-500 mt-1">
                    Updates your server-side salted scrypt password hash immediately.
                  </p>
                </div>

                {passwordMsg && (
                  <div
                    className={`p-3.5 rounded-lg text-xs border ${
                      passwordMsg.type === 'success'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : 'bg-red-50 border-red-200 text-red-800'
                    }`}
                  >
                    {passwordMsg.text}
                  </div>
                )}

                <form onSubmit={handleChangePassword} className="space-y-4">
                  <div>
                    <label htmlFor="cur-pw" className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Current Password
                    </label>
                    <input
                      id="cur-pw"
                      type="password"
                      required
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#5B047B]/30"
                    />
                  </div>
                  <div>
                    <label htmlFor="new-pw" className="block text-xs font-semibold text-slate-700 mb-1.5">
                      New Password (min 8 characters)
                    </label>
                    <input
                      id="new-pw"
                      type="password"
                      required
                      minLength={8}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#5B047B]/30"
                    />
                  </div>
                  <div>
                    <label htmlFor="cnf-pw" className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Confirm New Password
                    </label>
                    <input
                      id="cnf-pw"
                      type="password"
                      required
                      minLength={8}
                      value={confirmNewPassword}
                      onChange={(e) => setConfirmNewPassword(e.target.value)}
                      className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#5B047B]/30"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={passwordBusy}
                    className="px-5 py-2.5 text-sm font-semibold text-white bg-[#C8102E] hover:bg-[#A50D25] disabled:opacity-50 rounded-lg transition-colors"
                  >
                    {passwordBusy ? 'Updating Password...' : 'Update Admin Password'}
                  </button>
                </form>
              </section>

              <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Online Deployment Instructions
                  </h2>
                  <p className="text-xs text-slate-500 mt-1">
                    Checklist for publishing the OSLCS Employee ID Portal to production.
                  </p>
                </div>

                <ol className="space-y-3 text-sm text-slate-700 list-decimal pl-5 leading-relaxed">
                  <li>
                    <strong>Configure Production Secrets:</strong> Set{' '}
                    <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded">ADMIN_USERNAME</code>
                    ,{' '}
                    <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded">ADMIN_PASSCODE</code>
                    , and{' '}
                    <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded">SESSION_SECRET</code>{' '}
                    in your hosting environment or Cloud Run Secrets panel.
                  </li>
                  <li>
                    <strong>Verify Firestore Rules:</strong> Ensure{' '}
                    <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded">firestore.rules</code>{' '}
                    is deployed to your Firebase project so only verified administrators can create,
                    generate, or read employee ID card records.
                  </li>
                  <li>
                    <strong>Build &amp; Start Server:</strong> Run{' '}
                    <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded">npm run build</code>{' '}
                    to compile the frontend bundle into{' '}
                    <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded">dist/</code>, then
                    launch with{' '}
                    <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded">npm start</code> on
                    port <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded">3000</code>.
                  </li>
                  <li>
                    <strong>Authorized Domains:</strong> Add your custom production domain inside
                    Firebase Console → Authentication → Settings → Authorized domains so Admin
                    Google verification popups work seamlessly.
                  </li>
                </ol>
              </section>
            </div>
          )}
        </main>
      </div>

      {/* Employee Detail Modal */}
      {detailEmployee && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6 space-y-5">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-lg font-bold text-slate-900">{detailEmployee.fullName}</h3>
                <p className="text-xs font-mono-tabular text-[#5B047B] mt-0.5">
                  {detailEmployee.employeeCode} · {detailEmployee.applicationNumber}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailEmployee(null)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex gap-5 items-start">
              <img
                src={detailEmployee.photoDataUrl}
                alt={detailEmployee.fullName}
                className="w-28 h-36 object-cover rounded-lg border border-slate-200 shrink-0"
              />
              <dl className="space-y-2 text-sm flex-1">
                <div>
                  <dt className="text-xs text-slate-500">Designation</dt>
                  <dd className="font-semibold text-slate-900">{detailEmployee.designation}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Mobile Number</dt>
                  <dd className="font-mono-tabular text-slate-900">{detailEmployee.mobileNumber}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Submitted At</dt>
                  <dd className="font-mono-tabular text-xs text-slate-700">
                    {detailEmployee.submittedAt.toLocaleString('en-IN')}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Status</dt>
                  <dd className="font-semibold capitalize text-slate-900">
                    {detailEmployee.status}
                  </dd>
                </div>
                {detailEmployee.reviewedBy && (
                  <div>
                    <dt className="text-xs text-slate-500">Reviewed By</dt>
                    <dd className="text-xs text-slate-700">{detailEmployee.reviewedBy}</dd>
                  </div>
                )}
                {detailEmployee.rejectionReason && (
                  <div>
                    <dt className="text-xs text-slate-500">Rejection Reason</dt>
                    <dd className="text-xs text-red-700">{detailEmployee.rejectionReason}</dd>
                  </div>
                )}
              </dl>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => {
                  const target = detailEmployee;
                  setDetailEmployee(null);
                  setPreviewEmployee(target);
                }}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#5B047B] hover:bg-[#490363] rounded-lg"
              >
                Open ID Card Preview
              </button>
              <button
                type="button"
                onClick={() => setDetailEmployee(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reject Modal */}
      {rejectTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleRejectSubmit}
            className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4"
          >
            <h3 className="text-base font-bold text-slate-900">
              Reject Application ({rejectTarget.employeeCode})
            </h3>
            <p className="text-xs text-slate-600">
              Applicant: <strong>{rejectTarget.fullName}</strong> ({rejectTarget.designation})
            </p>
            <div>
              <label htmlFor="reject-reason" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Reason for Rejection
              </label>
              <textarea
                id="reject-reason"
                rows={3}
                maxLength={240}
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="e.g. Unclear photograph or designation mismatch"
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500/30"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={actionBusyId === rejectTarget.id}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#C8102E] hover:bg-[#A50D25] disabled:opacity-50 rounded-lg"
              >
                Confirm Rejection
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4">
            <h3 className="text-base font-bold text-slate-900">Delete Employee Record</h3>
            <p className="text-sm text-slate-600">
              Permanently remove <strong>{deleteTarget.fullName}</strong> (
              <span className="font-mono-tabular">{deleteTarget.employeeCode}</span>)? This action
              cannot be undone.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={actionBusyId === deleteTarget.id}
                onClick={handleDeleteConfirm}
                className="px-4 py-2 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 disabled:opacity-50 rounded-lg"
              >
                Delete Permanently
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ID Card Preview Modal */}
      <IdCardPreviewModal
        employee={previewEmployee}
        forceWatermark={false}
        onClose={() => setPreviewEmployee(null)}
        onRecordDownload={(format, emp) =>
          logCardDownload({
            employeeId: emp.id,
            employeeCode: emp.employeeCode,
            employeeName: emp.fullName,
            format,
            cardType: 'OFFICIAL',
            actor: adminActorLabel,
          })
        }
      />
    </div>
  );
}

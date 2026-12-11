import { BarChart3, FileText, IdCard, Menu, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { renderIdCardDataUrl } from '../lib/idCardCanvas';
import type { AdminSession } from '../types/oslcs';
import { DirectStudioWorkspace, type StudioTab } from './DirectStudioWorkspace';
import { OslcsLogo } from './OslcsLogo';

const SAMPLE_SILHOUETTE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 440" width="360" height="440"><rect width="360" height="440" fill="#E8EEF5"/><circle cx="180" cy="158" r="56" fill="#94A3B8"/><path d="M74 342 C74 268 122 232 180 232 C238 232 286 268 286 342 Z" fill="#94A3B8"/><text x="180" y="392" text-anchor="middle" font-family="Arial,sans-serif" font-size="22" font-weight="700" fill="#64748B" letter-spacing="2">SAMPLE PHOTO</text></svg>`;
const SAMPLE_SILHOUETTE_DATA_URL = `data:image/svg+xml;base64,${
  typeof btoa === 'function' ? btoa(SAMPLE_SILHOUETTE_SVG) : ''
}`;

const HERO_SKELETON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 937 1678" width="937" height="1678"><rect width="937" height="1678" fill="#FCFCE8"/><rect width="937" height="220" fill="#FCFCE8"/><polygon points="0,330 468,610 937,330 937,620 468,900 0,620" fill="#DC2626"/><rect x="0" y="1360" width="937" height="318" fill="#DC2626"/></svg>`;
const HERO_SKELETON_DATA_URL = `data:image/svg+xml;base64,${
  typeof btoa === 'function' ? btoa(HERO_SKELETON_SVG) : ''
}`;

const HERO_SAMPLE_EMPLOYEE = {
  employeeCode: 'OSLCS2024/10119',
  fullName: 'R. K. MOHANTY',
  designation: 'FIELD OFFICER',
  mobileNumber: '9876543210',
  photoDataUrl: SAMPLE_SILHOUETTE_DATA_URL,
};

interface PublicPortalProps {
  adminSession: AdminSession | null;
  initialStudioTab?: StudioTab;
  onAdminLogin: (session: AdminSession) => void;
  onAdminLogout: () => void;
}

const HOW_IT_WORKS_STEPS = [
  {
    step: '01',
    title: 'Open Generator & PDF Studio.',
    detail: 'Start ID Card Generation or PDF editing directly—no upfront login needed for staff.',
  },
  {
    step: '02',
    title: 'Enter employee details.',
    detail: 'Enter the employee legal name, official designation, and 10-digit mobile number.',
  },
  {
    step: '03',
    title: 'Upload photograph.',
    detail: 'Upload the employee portrait photograph framed cleanly inside the card hexagon.',
  },
  {
    step: '04',
    title: 'Enter code & generate.',
    detail: 'Enter the final-step generation code and click ID CARD GENERATE to issue OSLCS2024/10119+.',
  },
  {
    step: '05',
    title: 'Admin Panel Sign In.',
    detail: 'Sign in with Admin ID and password to inspect generated card totals, exports, and analytics.',
  },
];

export function PublicPortal({
  adminSession,
  initialStudioTab = 'generator',
  onAdminLogin,
  onAdminLogout,
}: PublicPortalProps) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [studioTab, setStudioTab] = useState<StudioTab>(initialStudioTab);
  const [heroSampleUrl, setHeroSampleUrl] = useState<string>(HERO_SKELETON_DATA_URL);

  // Contact Inquiry Form State
  const [contactName, setContactName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [contactMessage, setContactMessage] = useState('');
  const [contactBusy, setContactBusy] = useState(false);
  const [contactFeedback, setContactFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    setStudioTab(initialStudioTab);
  }, [initialStudioTab]);

  useEffect(() => {
    let active = true;
    renderIdCardDataUrl(HERO_SAMPLE_EMPLOYEE, { watermark: false })
      .then((url) => {
        if (active) setHeroSampleUrl(url);
      })
      .catch(() => {
        // Keep clean skeleton placeholder if rendering fails
      });
    return () => {
      active = false;
    };
  }, []);

  const scrollToSection = (id: string) => {
    setMobileNavOpen(false);
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const openStudioTab = (tab: StudioTab) => {
    setStudioTab(tab);
    scrollToSection('generate');
  };

  const handleContactSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setContactFeedback(null);
    setContactBusy(true);
    try {
      const resp = await fetch('/api/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: contactName,
          email: contactEmail,
          phone: contactPhone,
          message: contactMessage,
        }),
      });
      const data = (await resp.json()) as { ok?: boolean; inquiryId?: string; error?: string };
      if (!resp.ok) {
        throw new Error(data.error || 'Unable to send inquiry.');
      }
      setContactFeedback({
        type: 'success',
        text: `Inquiry recorded (${data.inquiryId}). Our Tamando head office team will respond shortly.`,
      });
      setContactName('');
      setContactEmail('');
      setContactPhone('');
      setContactMessage('');
    } catch (err) {
      setContactFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to send inquiry.',
      });
    } finally {
      setContactBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-white text-slate-900 flex flex-col">
      {/* Top Bar */}
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-sm border-b border-slate-200">
        <div className="max-w-[1400px] mx-auto px-6 h-16 flex items-center justify-between gap-6">
          <a
            href="#home"
            onClick={(e) => {
              e.preventDefault();
              scrollToSection('home');
            }}
            className="inline-flex items-center gap-2.5 text-sm lg:text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            <OslcsLogo size={34} />
            <span className="hidden sm:inline">Odisha State Labour Co-operative Society</span>
            <span className="sm:hidden">OSLCS</span>
          </a>

          <nav
            aria-label="Primary Navigation"
            className="hidden md:flex items-center gap-5 text-sm font-medium text-slate-600"
          >
            <a
              href="#home"
              onClick={(e) => {
                e.preventDefault();
                scrollToSection('home');
              }}
              className="hover:text-[#C8102E] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Home
            </a>
            <button
              type="button"
              onClick={() => openStudioTab('generator')}
              className="hover:text-[#C8102E] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              ID Card Generator
            </button>
            <button
              type="button"
              onClick={() => openStudioTab('pdf-studio')}
              className="hover:text-[#C8102E] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              PDF Studio
            </button>
            <button
              type="button"
              onClick={() => openStudioTab('admin-panel')}
              className="hover:text-[#5B047B] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Admin Panel
            </button>
            <a
              href="#contact"
              onClick={(e) => {
                e.preventDefault();
                scrollToSection('contact');
              }}
              className="hover:text-[#C8102E] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Contact
            </a>
          </nav>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => openStudioTab('admin-panel')}
              className="hidden lg:inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <BarChart3 className="w-3.5 h-3.5 text-[#5B047B]" />
              {adminSession ? `Admin (${adminSession.adminId})` : 'Admin Login'}
            </button>
            <button
              type="button"
              onClick={() => openStudioTab('generator')}
              className="hidden sm:inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#C8102E] hover:bg-[#A50D25] rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <IdCard className="w-3.5 h-3.5" />
              Generate ID Card
            </button>
            <button
              type="button"
              onClick={() => setMobileNavOpen((prev) => !prev)}
              aria-label="Toggle navigation menu"
              className="md:hidden p-2 text-slate-700 hover:bg-slate-100 rounded-lg"
            >
              {mobileNavOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {mobileNavOpen && (
          <div className="md:hidden border-t border-slate-200 bg-white px-6 py-4 space-y-2">
            <button
              type="button"
              onClick={() => scrollToSection('home')}
              className="block w-full text-left py-2 text-sm font-medium text-slate-700"
            >
              Home
            </button>
            <button
              type="button"
              onClick={() => openStudioTab('generator')}
              className="block w-full text-left py-2 text-sm font-semibold text-[#C8102E]"
            >
              ID Card Generator
            </button>
            <button
              type="button"
              onClick={() => openStudioTab('pdf-studio')}
              className="block w-full text-left py-2 text-sm font-semibold text-[#5B047B]"
            >
              PDF Studio
            </button>
            <button
              type="button"
              onClick={() => openStudioTab('admin-panel')}
              className="block w-full text-left py-2 text-sm font-semibold text-slate-800"
            >
              Admin Panel (ID &amp; Password)
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('contact')}
              className="block w-full text-left py-2 text-sm font-medium text-slate-700"
            >
              Contact
            </button>
          </div>
        )}
      </header>

      <main className="flex-1">
        {/* Hero Section */}
        <section id="home" className="border-b border-slate-200 bg-white">
          <div className="max-w-[1200px] mx-auto px-6 py-14 lg:py-20 grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
            <div className="lg:col-span-7 space-y-6">
              <p className="text-sm font-semibold text-[#5B047B]">
                Odisha State Labour Co-operative Society · Bhubaneswar
              </p>
              <h1
                className="font-display font-bold tracking-tight text-slate-900 leading-[1.08]"
                style={{ fontSize: 'clamp(2.25rem, 4vw, 3.5rem)', textWrap: 'balance' }}
              >
                OSLCS Direct ID Card &amp; PDF Studio
              </h1>
              <p className="text-lg text-slate-600 leading-relaxed max-w-xl">
                Official platform for{' '}
                <strong className="font-semibold text-slate-900">
                  Odisha State Labour Co-operative Society
                </strong>
                . Anyone can edit documents in PDF Studio or generate employee ID cards with the
                final verification code, while the Admin Panel stays protected by Admin ID and
                password.
              </p>

              <div className="pt-2 flex flex-wrap items-center gap-3.5">
                <button
                  type="button"
                  onClick={() => openStudioTab('generator')}
                  className="inline-flex items-center gap-2.5 px-6 py-3.5 text-sm font-semibold text-white bg-[#C8102E] hover:bg-[#A50D25] rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <IdCard className="w-4 h-4" />
                  ID Card Generator
                </button>
                <button
                  type="button"
                  onClick={() => openStudioTab('pdf-studio')}
                  className="inline-flex items-center gap-2 px-5 py-3.5 text-sm font-semibold text-[#5B047B] border border-slate-300 hover:border-[#5B047B]/50 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <FileText className="w-4 h-4" />
                  Open PDF Studio
                </button>
                <button
                  type="button"
                  onClick={() => openStudioTab('admin-panel')}
                  className="inline-flex items-center gap-2 px-5 py-3.5 text-sm font-semibold text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <BarChart3 className="w-4 h-4 text-[#5B047B]" />
                  Admin Panel
                </button>
              </div>

              <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                <span>At/Po/Ps: Tamando, Bhubaneswar, Khurda – 752054</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono-tabular">Code Series: OSLCS2024/10119+</span>
                <span aria-hidden="true">·</span>
                <span>Admin ID &amp; Password Protected Panel</span>
              </div>
            </div>

            <div className="lg:col-span-5 flex justify-center lg:justify-end">
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-6 max-w-sm w-full flex flex-col items-center">
                <div className="relative w-60 sm:w-64">
                  <img
                    src={heroSampleUrl}
                    alt="Sample Odisha State Labour Co-operative Society Employee ID Card"
                    referrerPolicy="no-referrer"
                    className="w-full h-auto rounded-md border border-slate-200 shadow-sm"
                  />
                </div>
                <div className="mt-4 text-center">
                  <p className="text-xs font-semibold text-slate-900">
                    Odisha State Labour Co-operative Society
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Sample ID Card Preview · Official Card Template
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Direct ID Card Generator, PDF Studio & Admin Panel Workspace */}
        <section id="generate" className="border-b border-slate-200 bg-slate-50">
          <div className="max-w-[1400px] mx-auto px-4 sm:px-6 py-12 sm:py-16 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div>
                <p className="text-xs font-semibold text-[#C8102E]">
                  Direct Workspace · ID Card Issuance, PDF Studio &amp; Admin Panel
                </p>
                <h2 className="mt-1 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
                  OSLCS ID Card Generator &amp; PDF Management Studio
                </h2>
              </div>
              <p className="text-xs text-slate-500 font-mono-tabular">
                Swarup Kumar Rout · Add. Secretary
              </p>
            </div>

            <DirectStudioWorkspace
              adminSession={adminSession}
              activeTab={studioTab}
              onChangeTab={setStudioTab}
              onAdminLogin={onAdminLogin}
              onAdminLogout={onAdminLogout}
            />
          </div>
        </section>

        {/* How It Works Section */}
        <section id="how-it-works" className="border-b border-slate-200 bg-white">
          <div className="max-w-[1200px] mx-auto px-6 py-16">
            <div className="max-w-2xl mb-10">
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
                Official Issuance Process
              </h2>
              <p className="mt-2 text-sm sm:text-base text-slate-600">
                Every employee ID card is verified, coded sequentially from OSLCS2024/10119, and
                tracked in the Admin Panel in five streamlined steps.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-5">
              {HOW_IT_WORKS_STEPS.map((item) => (
                <div
                  key={item.step}
                  className="bg-slate-50 border border-slate-200 rounded-xl p-5 flex flex-col justify-between"
                >
                  <div>
                    <span className="text-sm font-bold font-mono-tabular text-[#C8102E]">
                      {item.step}.
                    </span>
                    <h3 className="mt-2 text-base font-semibold text-slate-900">{item.title}</h3>
                    <p className="mt-2 text-xs text-slate-600 leading-relaxed">{item.detail}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* About Us Section */}
        <section id="about" className="border-b border-slate-200 bg-slate-50/70">
          <div className="max-w-[1200px] mx-auto px-6 py-16 grid grid-cols-1 lg:grid-cols-12 gap-10">
            <div className="lg:col-span-5 space-y-3">
              <p className="text-xs font-semibold text-[#C8102E]">About the Organisation</p>
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
                Odisha State Labour Co-operative Society
              </h2>
              <p className="text-sm text-slate-600 leading-relaxed">
                Progress Through Co-operative · Unity Is Strength. Headquartered at At/Po/Ps:
                Tamando, Bhubaneswar, Khurda – 752054, OSLCS coordinates workforce welfare, branch
                administration, and field operations across Odisha.
              </p>
            </div>
            <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-6">
              <div className="bg-white border border-slate-200 rounded-xl p-6">
                <h3 className="text-base font-semibold text-slate-900">
                  Sequential Code Integrity
                </h3>
                <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                  Every ID card issued with the final-step confirmation code receives a sequential
                  employee code continuing from OSLCS2024/10119 with Admin Panel audit tracking.
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-6">
                <h3 className="text-base font-semibold text-slate-900">
                  Open PDF Management Studio
                </h3>
                <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                  Edit PDF text, adjust logos, merge, split, rotate, watermark, compress, and export
                  official documents cleanly without login gates.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Contact Section */}
        <section id="contact" className="bg-white">
          <div className="max-w-[1200px] mx-auto px-6 py-16 grid grid-cols-1 lg:grid-cols-12 gap-10">
            <div className="lg:col-span-5 space-y-4">
              <p className="text-xs font-semibold text-[#5B047B]">Contact &amp; Support</p>
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
                Head Office Correspondence
              </h2>
              <div className="space-y-3 text-sm text-slate-600 pt-2">
                <div>
                  <p className="font-semibold text-slate-900">Registered Office</p>
                  <p>Odisha State Labour Co-operative Society Ltd.</p>
                  <p>At/Po/Ps: Tamando, Bhubaneswar, Khurda – 752054</p>
                </div>
                <div>
                  <p className="font-semibold text-slate-900">ID Issuance Desk Hours</p>
                  <p>Monday – Saturday · 10:00 AM to 5:30 PM IST</p>
                </div>
              </div>
            </div>

            <form
              onSubmit={handleContactSubmit}
              className="lg:col-span-7 bg-slate-50 border border-slate-200 rounded-xl p-6 sm:p-8 space-y-4"
            >
              {contactFeedback && (
                <div
                  className={`p-3.5 rounded-lg text-sm border ${
                    contactFeedback.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-red-50 border-red-200 text-red-800'
                  }`}
                >
                  {contactFeedback.text}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="contact-name" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Your Name
                  </label>
                  <input
                    id="contact-name"
                    type="text"
                    required
                    value={contactName}
                    onChange={(e) => setContactName(e.target.value)}
                    placeholder="Full name"
                    className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#5B047B]/30"
                  />
                </div>
                <div>
                  <label htmlFor="contact-email" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Email Address
                  </label>
                  <input
                    id="contact-email"
                    type="email"
                    required
                    value={contactEmail}
                    onChange={(e) => setContactEmail(e.target.value)}
                    placeholder="name@example.com"
                    className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#5B047B]/30"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="contact-phone" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Phone Number (Optional)
                </label>
                <input
                  id="contact-phone"
                  type="tel"
                  value={contactPhone}
                  onChange={(e) => setContactPhone(e.target.value)}
                  placeholder="10-digit mobile number"
                  className="w-full px-3.5 py-2 text-sm font-mono-tabular bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#5B047B]/30"
                />
              </div>

              <div>
                <label htmlFor="contact-message" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Message or ID Card Request
                </label>
                <textarea
                  id="contact-message"
                  required
                  rows={3}
                  value={contactMessage}
                  onChange={(e) => setContactMessage(e.target.value)}
                  placeholder="Share your designation, mobile number, or ID card request..."
                  className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#5B047B]/30"
                />
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={contactBusy}
                  className="px-5 py-2.5 text-sm font-semibold text-white bg-[#5B047B] hover:bg-[#490363] disabled:opacity-50 rounded-lg transition-colors"
                >
                  {contactBusy ? 'Sending...' : 'Send Inquiry'}
                </button>
              </div>
            </form>
          </div>
        </section>
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-slate-200 bg-slate-50">
        <div className="max-w-[1200px] mx-auto px-6 py-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-slate-500">
          <div className="flex items-center gap-3">
            <OslcsLogo size={36} />
            <div>
              <p className="font-semibold text-slate-900">
                Odisha State Labour Co-operative Society – Online Employee ID Card Generator
              </p>
              <p className="mt-0.5">
                At/Po/Ps: Tamando, Bhubaneswar, Khurda – 752054
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-5">
            <button
              type="button"
              onClick={() => openStudioTab('generator')}
              className="hover:text-slate-900"
            >
              ID Card Generator
            </button>
            <button
              type="button"
              onClick={() => openStudioTab('pdf-studio')}
              className="hover:text-slate-900"
            >
              PDF Studio
            </button>
            <button
              type="button"
              onClick={() => openStudioTab('admin-panel')}
              className="hover:text-slate-900"
            >
              Admin Panel
            </button>
            <span>© {new Date().getFullYear()} Odisha State Labour Co-operative Society</span>
          </div>
        </div>
      </footer>
    </div>
  );
}

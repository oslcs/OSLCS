import {
  IdCard,
  Lock,
  Menu,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { renderIdCardDataUrl } from '../lib/idCardCanvas';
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
  employeeCode: 'OSLCS2024/00001',
  fullName: 'R. K. MOHANTY',
  designation: 'FIELD OFFICER',
  mobileNumber: '9876543210',
  photoDataUrl: SAMPLE_SILHOUETTE_DATA_URL,
};

interface PublicPortalProps {
  onNavigate: (path: string) => void;
  focusGeneratorInitially?: boolean;
}

const HOW_IT_WORKS_STEPS = [
  {
    step: '01',
    title: 'Admin authentication.',
    detail: 'Authorized OSLCS administrator signs in securely to the management portal.',
  },
  {
    step: '02',
    title: 'Enter employee details.',
    detail: 'Administrator enters the employee legal name, official designation, and mobile number.',
  },
  {
    step: '03',
    title: 'Assign unique code.',
    detail: 'System issues a unique sequential employee code from OSLCS2024/10107+ with no duplicates.',
  },
  {
    step: '04',
    title: 'Upload photograph.',
    detail: 'Administrator uploads the employee portrait photograph framed inside the card hexagon.',
  },
  {
    step: '05',
    title: 'Generate & export card.',
    detail: 'Administrator generates and downloads the official ID card in PNG, PDF, or Print formats.',
  },
];

export function PublicPortal({ onNavigate, focusGeneratorInitially }: PublicPortalProps) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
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
      {/* Top Bar Contract: [Brand wordmark] — [4-5 nav links] — [1 primary action] */}
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-sm border-b border-slate-200">
        <div className="max-w-[1200px] mx-auto px-6 h-16 flex items-center justify-between gap-6">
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
            <a
              href="#about"
              onClick={(e) => {
                e.preventDefault();
                scrollToSection('about');
              }}
              className="hover:text-[#C8102E] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              About Us
            </a>
            <a
              href="#how-it-works"
              onClick={(e) => {
                e.preventDefault();
                scrollToSection('how-it-works');
              }}
              className="hover:text-[#C8102E] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Issuance Process
            </a>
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

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('/admin/login')}
              className="hidden sm:inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#C8102E] hover:bg-[#A50D25] rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Lock className="w-3.5 h-3.5" />
              Admin Login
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
              onClick={() => scrollToSection('about')}
              className="block w-full text-left py-2 text-sm font-medium text-slate-700"
            >
              About Us
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('how-it-works')}
              className="block w-full text-left py-2 text-sm font-medium text-slate-700"
            >
              Issuance Process
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('contact')}
              className="block w-full text-left py-2 text-sm font-medium text-slate-700"
            >
              Contact
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileNavOpen(false);
                onNavigate('/admin/login');
              }}
              className="block w-full text-left py-2 text-sm font-semibold text-[#C8102E]"
            >
              Admin Login
            </button>
          </div>
        )}
      </header>

      <main className="flex-1">
        {/* Hero Section */}
        <section id="home" className="border-b border-slate-200 bg-white">
          <div className="max-w-[1200px] mx-auto px-6 py-16 lg:py-24 grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
            <div className="lg:col-span-7 space-y-6">
              <p className="text-sm font-semibold text-[#5B047B]">
                Odisha State Labour Co-operative Society · Bhubaneswar
              </p>
              <h1
                className="font-display font-bold tracking-tight text-slate-900 leading-[1.08]"
                style={{ fontSize: 'clamp(2.25rem, 4vw, 3.5rem)', textWrap: 'balance' }}
              >
                OSLCS Automatic Employee ID Card Generator
              </h1>
              <p className="text-lg text-slate-600 leading-relaxed max-w-xl">
                Official employee identity cards for{' '}
                <strong className="font-semibold text-slate-900">
                  Odisha State Labour Co-operative Society
                </strong>{' '}
                are created and generated exclusively through the authorized Administrative Portal with
                unique sequential code issuance.
              </p>

              <div className="pt-2 flex flex-wrap items-center gap-4">
                <button
                  type="button"
                  onClick={() => onNavigate('/admin/login')}
                  className="inline-flex items-center gap-2.5 px-6 py-3.5 text-sm font-semibold text-white bg-[#C8102E] hover:bg-[#A50D25] rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <IdCard className="w-4 h-4" />
                  ADMIN LOGIN TO GENERATE ID CARD
                </button>
                <a
                  href="#how-it-works"
                  onClick={(e) => {
                    e.preventDefault();
                    scrollToSection('how-it-works');
                  }}
                  className="px-5 py-3.5 text-sm font-semibold text-[#5B047B] border border-slate-200 hover:border-[#5B047B]/40 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  View Process
                </a>
              </div>

              <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                <span>At/Po/Ps: Tamando, Bhubaneswar, Khurda – 752054</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono-tabular">Code Series: OSLCS2024/10107+</span>
                <span aria-hidden="true">·</span>
                <span>Admin-Authorized Issuance Only</span>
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
                    Sample ID Card Preview · Admin-Issued Official Card
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* How It Works Section */}
        <section id="how-it-works" className="border-b border-slate-200 bg-slate-50/70">
          <div className="max-w-[1200px] mx-auto px-6 py-16">
            <div className="max-w-2xl mb-10">
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
                Official Issuance Process
              </h2>
              <p className="mt-2 text-sm sm:text-base text-slate-600">
                Every employee ID card is verified, coded, and generated exclusively by the OSLCS
                administrator in five controlled steps.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-5">
              {HOW_IT_WORKS_STEPS.map((item) => (
                <div
                  key={item.step}
                  className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between"
                >
                  <div>
                    <span className="text-sm font-bold font-mono-tabular text-[#C8102E]">
                      {item.step}.
                    </span>
                    <h3 className="mt-2 text-base font-semibold text-slate-900">
                      {item.title}
                    </h3>
                    <p className="mt-2 text-xs text-slate-600 leading-relaxed">
                      {item.detail}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Admin-Only Issuance Access Notice */}
        <section id="generate" className="border-b border-slate-200 bg-white">
          <div className="max-w-[1200px] mx-auto px-6 py-16">
            <div className="bg-slate-50 border border-slate-200 rounded-2xl p-8 sm:p-10 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
              <div className="lg:col-span-8 space-y-3">
                <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#5B047B]">
                  <ShieldCheck className="w-4 h-4" />
                  <span>Restricted Administrative Access</span>
                </div>
                <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
                  ID Card Creation &amp; Generation Is Admin-Only
                </h2>
                <p className="text-sm sm:text-base text-slate-600 leading-relaxed max-w-2xl">
                  To preserve sequential employee code integrity (starting from{' '}
                  <span className="font-mono-tabular font-semibold text-slate-900">
                    OSLCS2024/10107
                  </span>
                  ) and prevent unauthorized card generation, only the verified Odisha State Labour
                  Co-operative Society administrator can create employee records and generate official
                  ID cards.
                </p>
                {focusGeneratorInitially && (
                  <p className="text-xs font-medium text-[#C8102E]">
                    Please sign in via the Administrator Portal to create or download an employee ID
                    card.
                  </p>
                )}
              </div>

              <div className="lg:col-span-4 flex flex-col sm:flex-row lg:flex-col gap-3 lg:items-end">
                <button
                  type="button"
                  onClick={() => onNavigate('/admin/login')}
                  className="inline-flex items-center justify-center gap-2 px-6 py-3.5 text-sm font-semibold text-white bg-[#C8102E] hover:bg-[#A50D25] rounded-lg transition-colors whitespace-nowrap"
                >
                  <Lock className="w-4 h-4" />
                  Open Admin Portal
                </button>
                <button
                  type="button"
                  onClick={() => scrollToSection('contact')}
                  className="inline-flex items-center justify-center px-5 py-3 text-sm font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
                >
                  Contact Head Office
                </button>
              </div>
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
                  Every administrator-issued registration receives a non-duplicating sequential
                  employee code continuing from OSLCS2024/10107 with timestamped audit logging.
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-6">
                <h3 className="text-base font-semibold text-slate-900">
                  Authorized Official Issuance
                </h3>
                <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                  Official Odisha State Labour Co-operative Society ID cards are generated in
                  high-resolution PNG, PDF, and print formats exclusively by authorized administration.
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
          <div className="flex items-center gap-5">
            <a
              href="#how-it-works"
              onClick={(e) => {
                e.preventDefault();
                scrollToSection('how-it-works');
              }}
              className="hover:text-slate-900"
            >
              Issuance Process
            </a>
            <a
              href="/admin/login"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/admin/login');
              }}
              className="hover:text-slate-900"
            >
              Admin Portal
            </a>
            <span>© {new Date().getFullYear()} Odisha State Labour Co-operative Society</span>
          </div>
        </div>
      </footer>
    </div>
  );
}

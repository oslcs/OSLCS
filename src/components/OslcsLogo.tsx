export const OSLCS_LOGO_PATH =
  '/assets/aistudio/WhatsApp_Image_2026-10-29_at_9.16.11_AM_57460a2b.jpeg';

interface OslcsLogoProps {
  size?: number;
  fill?: boolean;
  className?: string;
}

export function OslcsLogo({ size = 36, fill = false, className = '' }: OslcsLogoProps) {
  return (
    <span
      className={`inline-flex items-center justify-center rounded-full overflow-hidden bg-white border border-slate-200 shrink-0 ${
        fill ? 'w-full h-full' : ''
      } ${className}`}
      style={fill ? undefined : { width: size, height: size }}
    >
      <img
        src={OSLCS_LOGO_PATH}
        alt="Odisha State Labour Co-operative Society Logo"
        referrerPolicy="no-referrer"
        className="w-full h-full object-cover scale-[1.06]"
      />
    </span>
  );
}

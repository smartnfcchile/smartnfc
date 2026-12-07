// Ilustración SVG liviana (sin dependencias): llavero SmartNFC acercándose a un celular con ondas NFC.
export default function KeychainTap({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 420 380" role="img" aria-label="Llavero SmartNFC acercándose a un celular que se activa por NFC">
      <defs>
        <linearGradient id="kt-phone" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#1E293B" /><stop offset="1" stopColor="#0B1222" /></linearGradient>
        <linearGradient id="kt-screen" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#1D4ED8" /><stop offset="1" stopColor="#0F172A" /></linearGradient>
        <linearGradient id="kt-tag" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#3B82F6" /><stop offset="1" stopColor="#1E3A8A" /></linearGradient>
        <radialGradient id="kt-glow"><stop offset="0" stopColor="#60A5FA" stopOpacity=".55" /><stop offset="1" stopColor="#60A5FA" stopOpacity="0" /></radialGradient>
      </defs>
      <circle cx="250" cy="190" r="170" fill="url(#kt-glow)" />
      {/* Celular */}
      <g transform="rotate(8 270 190)">
        <rect x="190" y="40" width="160" height="300" rx="28" fill="url(#kt-phone)" stroke="#334155" strokeWidth="2" />
        <rect x="200" y="52" width="140" height="276" rx="20" fill="url(#kt-screen)" />
        <rect x="245" y="60" width="50" height="8" rx="4" fill="#0B1222" />
        <circle cx="270" cy="120" r="24" fill="#F8FAFC" opacity=".95" />
        <path d="M262 120h16M270 112v16" stroke="#2563EB" strokeWidth="4" strokeLinecap="round" />
        <rect x="222" y="160" width="96" height="10" rx="5" fill="#F8FAFC" opacity=".9" />
        <rect x="236" y="178" width="68" height="7" rx="3.5" fill="#93C5FD" opacity=".8" />
        <rect x="218" y="206" width="104" height="30" rx="10" fill="#16A34A" />
        <rect x="218" y="244" width="104" height="30" rx="10" fill="#F8FAFC" opacity=".15" />
        <rect x="218" y="282" width="104" height="30" rx="10" fill="#F8FAFC" opacity=".15" />
      </g>
      {/* Ondas NFC */}
      <g fill="none" stroke="#93C5FD" strokeWidth="5" strokeLinecap="round">
        <path d="M168 150a40 40 0 0 1 0 56" opacity=".95" />
        <path d="M184 136a62 62 0 0 1 0 84" opacity=".65" />
        <path d="M200 122a84 84 0 0 1 0 112" opacity=".35" />
      </g>
      {/* Llavero */}
      <g transform="rotate(-14 100 210)">
        <circle cx="100" cy="92" r="26" fill="none" stroke="#CBD5E1" strokeWidth="7" />
        <rect x="92" y="112" width="16" height="22" rx="4" fill="#94A3B8" />
        <rect x="44" y="130" width="112" height="150" rx="30" fill="url(#kt-tag)" stroke="#93C5FD" strokeWidth="2" />
        <circle cx="100" cy="146" r="7" fill="#0B1222" />
        <g fill="none" stroke="#F8FAFC" strokeWidth="5" strokeLinecap="round">
          <path d="M90 196a14 14 0 0 1 0 20" /><path d="M100 186a28 28 0 0 1 0 40" /><path d="M110 176a42 42 0 0 1 0 60" />
        </g>
        <text x="100" y="262" textAnchor="middle" fill="#F8FAFC" fontSize="15" fontWeight="800" fontFamily="Inter, system-ui, sans-serif">SmartNFC</text>
      </g>
    </svg>
  );
}

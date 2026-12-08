// Brand payment marks, drawn as inline SVG in each network's own
// colors and typography style: OXXO (red wordmark), Mercado Pago
// (blue handshake roundel + wordmark), SPEI (Banxico's interbank
// system wordmark) and the generic card networks KYVA PAY accepts.
// They render at any size without external requests and inherit the
// checkout's animated shine/float treatments from theme.css.

export function OxxoLogo({ height = 22, className = "" }: { height?: number; className?: string }) {
  return (
    <svg height={height} viewBox="0 0 120 40" role="img" aria-label="OXXO" className={className}>
      <rect x="1" y="1" width="118" height="38" rx="9" fill="#ffffff" stroke="#e5e7eb" />
      <text x="60" y="29" textAnchor="middle" fontFamily="Archivo, Arial, sans-serif" fontWeight={900} fontSize="23" letterSpacing="1" fill="#e1251b">
        OXXO
      </text>
      <rect x="14" y="32.5" width="92" height="3" rx="1.5" fill="#f7b500" />
    </svg>
  );
}

export function MercadoPagoLogo({ height = 22, className = "" }: { height?: number; className?: string }) {
  return (
    <svg height={height} viewBox="0 0 196 40" role="img" aria-label="Mercado Pago" className={className}>
      <circle cx="20" cy="20" r="17" fill="#009ee3" />
      {/* Stylized handshake: two clasped arcs inside the roundel. */}
      <path d="M11 22c2.5 3.5 5.5 5.5 9 5.5s6.5-2 9-5.5" fill="none" stroke="#ffffff" strokeWidth="2.6" strokeLinecap="round" />
      <path d="M10 16.5 16 12l4 3.5L24 12l6 4.5" fill="none" stroke="#ffffff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
      <text x="44" y="19" fontFamily="Archivo, Arial, sans-serif" fontWeight={800} fontSize="14.5" fill="#009ee3">
        mercado
      </text>
      <text x="44" y="35" fontFamily="Archivo, Arial, sans-serif" fontWeight={800} fontSize="14.5" fill="#009ee3">
        pago
      </text>
    </svg>
  );
}

export function SpeiLogo({ height = 22, className = "" }: { height?: number; className?: string }) {
  return (
    <svg height={height} viewBox="0 0 118 40" role="img" aria-label="SPEI" className={className}>
      <rect x="1" y="1" width="116" height="38" rx="9" fill="#eaf1fb" />
      {/* Two opposing transfer arrows: money moving bank to bank. */}
      <path d="M14 15h17m0 0-4.5-4.5M31 15l-4.5 4.5" fill="none" stroke="#0b3d91" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" transform="translate(0,-1)" />
      <path d="M31 27H14m0 0 4.5-4.5M14 27l4.5 4.5" fill="none" stroke="#3e7bfa" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" transform="translate(0,-1)" />
      <text x="40" y="28" fontFamily="Archivo, Arial, sans-serif" fontWeight={900} fontSize="19" letterSpacing="1.5" fill="#0b3d91">
        SPEI
      </text>
    </svg>
  );
}

export function CardLogos({ height = 22, className = "" }: { height?: number; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1.5 ${className}`} role="img" aria-label="Visa y Mastercard">
      <svg height={height} viewBox="0 0 52 34">
        <rect x="1" y="1" width="50" height="32" rx="6" fill="#ffffff" stroke="#e5e7eb" />
        <text x="26" y="22" textAnchor="middle" fontFamily="Archivo, Arial, sans-serif" fontWeight={900} fontStyle="italic" fontSize="12" fill="#1a1f71">
          VISA
        </text>
      </svg>
      <svg height={height} viewBox="0 0 52 34">
        <rect x="1" y="1" width="50" height="32" rx="6" fill="#ffffff" stroke="#e5e7eb" />
        <circle cx="21" cy="17" r="8" fill="#eb001b" />
        <circle cx="32" cy="17" r="8" fill="#f79e1b" fillOpacity="0.9" />
      </svg>
    </span>
  );
}

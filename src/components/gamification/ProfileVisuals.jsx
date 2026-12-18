import React from 'react';
import { cn } from '@/lib/utils';
import { DEFAULT_EQUIPPED } from '@/lib/apiShared/shopCatalog';

/** Capas de perfil desenhadas em CSS e SVG puro, sem imagens de terceiros. */
export function ProfileCover({ coverId = DEFAULT_EQUIPPED.cover, className = '' }) {
  const id = coverId || DEFAULT_EQUIPPED.cover;

  return (
    <div
      data-cover-id={id}
      className={cn(
        'relative w-full overflow-hidden rounded-t-2xl bg-[#0d0d11]',
        className,
      )}
      aria-hidden="true"
    >
      {id === 'cover_linhas_ouro' ? (
        <svg viewBox="0 0 800 220" preserveAspectRatio="xMidYMid slice" className="h-full w-full">
          <rect width="800" height="220" fill="#0d0d11" />
          <g fill="none" stroke="#d4af67" strokeOpacity="0.28" strokeWidth="1.4">
            <path d="M-40 185 C 140 120, 260 210, 440 140 C 600 78, 700 155, 840 92" />
            <path d="M-40 150 C 150 85, 290 175, 465 106 C 615 48, 710 120, 840 60" strokeOpacity="0.2" />
            <path d="M-40 215 C 160 152, 310 232, 480 165 C 630 105, 720 180, 840 125" strokeOpacity="0.16" />
            <path d="M-40 112 C 180 55, 310 138, 495 72 C 635 22, 725 82, 840 28" strokeOpacity="0.12" />
          </g>
          <line x1="0" y1="219" x2="800" y2="219" stroke="#d4af67" strokeOpacity="0.35" strokeWidth="1" />
        </svg>
      ) : id === 'cover_grade_ambar' ? (
        <svg viewBox="0 0 800 220" preserveAspectRatio="xMidYMid slice" className="h-full w-full">
          <rect width="800" height="220" fill="#100d0b" />
          <g stroke="#e59a42" strokeOpacity="0.16" strokeWidth="1">
            {Array.from({ length: 17 }, (_, i) => (
              <line key={`v-${i}`} x1={i * 52} y1="0" x2={i * 52} y2="220" />
            ))}
            {Array.from({ length: 6 }, (_, i) => (
              <line key={`h-${i}`} x1="0" y1={i * 42} x2="800" y2={i * 42} />
            ))}
          </g>
          <circle cx="640" cy="48" r="140" fill="#e59a42" fillOpacity="0.11" />
          <line x1="0" y1="219" x2="800" y2="219" stroke="#e59a42" strokeOpacity="0.4" strokeWidth="1" />
        </svg>
      ) : id === 'cover_esmeralda_ondas' ? (
        <svg viewBox="0 0 800 220" preserveAspectRatio="xMidYMid slice" className="h-full w-full">
          <rect width="800" height="220" fill="#0b100e" />
          <g fill="none" stroke="#3fc694" strokeWidth="1.5">
            <path d="M0 170 Q 100 130, 200 170 T 400 170 T 600 170 T 800 170" strokeOpacity="0.32" />
            <path d="M0 135 Q 100 95, 200 135 T 400 135 T 600 135 T 800 135" strokeOpacity="0.22" />
            <path d="M0 100 Q 100 60, 200 100 T 400 100 T 600 100 T 800 100" strokeOpacity="0.14" />
            <path d="M0 65 Q 100 25, 200 65 T 400 65 T 600 65 T 800 65" strokeOpacity="0.09" />
          </g>
          <line x1="0" y1="219" x2="800" y2="219" stroke="#3fc694" strokeOpacity="0.38" strokeWidth="1" />
        </svg>
      ) : id === 'cover_ametista_constelacao' ? (
        <svg viewBox="0 0 800 220" preserveAspectRatio="xMidYMid slice" className="h-full w-full">
          <rect width="800" height="220" fill="#0e0c14" />
          <g stroke="#a27cf7" strokeOpacity="0.24" strokeWidth="1.1">
            <line x1="90" y1="150" x2="210" y2="82" />
            <line x1="210" y1="82" x2="355" y2="128" />
            <line x1="355" y1="128" x2="495" y2="62" />
            <line x1="495" y1="62" x2="640" y2="112" />
            <line x1="640" y1="112" x2="735" y2="54" />
            <line x1="210" y1="82" x2="290" y2="38" />
            <line x1="495" y1="62" x2="555" y2="162" />
          </g>
          {[
            [90, 150, 3.2, '#a27cf7'],
            [210, 82, 4, '#d4af67'],
            [290, 38, 2.5, '#a27cf7'],
            [355, 128, 3.2, '#a27cf7'],
            [495, 62, 4.2, '#d4af67'],
            [555, 162, 2.6, '#a27cf7'],
            [640, 112, 3.4, '#a27cf7'],
            [735, 54, 3.8, '#d4af67'],
          ].map(([cx, cy, r, fill], idx) => (
            <circle key={idx} cx={cx} cy={cy} r={r} fill={fill} fillOpacity="0.72" />
          ))}
          <line x1="0" y1="219" x2="800" y2="219" stroke="#a27cf7" strokeOpacity="0.4" strokeWidth="1" />
        </svg>
      ) : (
        <svg viewBox="0 0 800 220" preserveAspectRatio="xMidYMid slice" className="h-full w-full">
          <rect width="800" height="220" fill="#101014" />
          <line x1="48" y1="168" x2="752" y2="168" stroke="#d4af67" strokeOpacity="0.14" strokeWidth="1" />
          <line x1="0" y1="219" x2="800" y2="219" stroke="#d4af67" strokeOpacity="0.24" strokeWidth="1" />
        </svg>
      )}
    </div>
  );
}

const FRAME_SIZES = {
  sm: { box: 40, inner: 32, text: 'text-xs' },
  md: { box: 56, inner: 44, text: 'text-base' },
  lg: { box: 84, inner: 68, text: 'text-2xl' },
};

function initialOf(name) {
  const clean = String(name || '').trim();
  return clean ? clean[0].toUpperCase() : 'P';
}

/** Avatar (foto existente ou inicial) envolvido pela moldura equipada em SVG/CSS puro. */
export function AvatarWithFrame({
  name = 'Praxis',
  avatarUrl = null,
  frameId = DEFAULT_EQUIPPED.frame,
  size = 'lg',
  className = '',
}) {
  const dims = FRAME_SIZES[size] || FRAME_SIZES.lg;
  const id = frameId || DEFAULT_EQUIPPED.frame;
  const half = dims.box / 2;
  const rOuter = half - 2;
  const rInner = half - 5;

  return (
    <div
      data-frame-id={id}
      className={cn('relative inline-flex shrink-0 items-center justify-center', className)}
      style={{ width: dims.box, height: dims.box }}
    >
      <svg
        width={dims.box}
        height={dims.box}
        viewBox={`0 0 ${dims.box} ${dims.box}`}
        className="pointer-events-none absolute inset-0"
        aria-hidden="true"
      >
        {id === 'frame_ouro_fino' ? (
          <>
            <circle cx={half} cy={half} r={rOuter} fill="none" stroke="#d4af67" strokeWidth="2.2" />
            <circle cx={half} cy={half} r={rInner} fill="none" stroke="#e2c997" strokeOpacity="0.45" strokeWidth="1" />
          </>
        ) : id === 'frame_ambar_solar' ? (
          <>
            <circle cx={half} cy={half} r={rOuter} fill="none" stroke="#e59a42" strokeWidth="2.4" />
            <circle cx={half} cy={2.5} r="2.2" fill="#f0b975" />
            <circle cx={half} cy={dims.box - 2.5} r="2.2" fill="#f0b975" />
            <circle cx={2.5} cy={half} r="2.2" fill="#f0b975" />
            <circle cx={dims.box - 2.5} cy={half} r="2.2" fill="#f0b975" />
          </>
        ) : id === 'frame_esmeralda_folha' ? (
          <>
            <circle cx={half} cy={half} r={rOuter} fill="none" stroke="#3fc694" strokeWidth="2.4" />
            <circle cx={half} cy={half} r={rInner} fill="none" stroke="#7ddbb6" strokeOpacity="0.45" strokeWidth="1.2" strokeDasharray="4 3" />
          </>
        ) : id === 'frame_ametista_prisma' ? (
          <>
            <circle cx={half} cy={half} r={rOuter} fill="none" stroke="#a27cf7" strokeWidth="2.4" />
            <circle cx={half} cy={half} r={rInner} fill="none" stroke="#d4af67" strokeOpacity="0.55" strokeWidth="1.2" />
            <rect x={half - 2.2} y={0.8} width="4.4" height="4.4" transform={`rotate(45 ${half} 3)`} fill="#d4af67" />
          </>
        ) : (
          <circle cx={half} cy={half} r={rOuter} fill="none" stroke="hsl(240 6% 24%)" strokeWidth="1.5" />
        )}
      </svg>

      <div
        className="flex items-center justify-center overflow-hidden rounded-full border border-border/80 bg-secondary text-foreground"
        style={{ width: dims.inner, height: dims.inner }}
      >
        {avatarUrl ? (
          <img
            src={avatarUrl}
            alt={`Foto de ${name}`}
            className="h-full w-full object-cover"
          />
        ) : (
          <span className={cn('font-display font-semibold select-none', dims.text)}>
            {initialOf(name)}
          </span>
        )}
      </div>
    </div>
  );
}

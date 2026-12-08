import type { TrackPieceType } from '@engine/types';

interface TrackPieceIconProps {
  type: TrackPieceType;
  className?: string;
}

/**
 * Crisp inline SVG track-piece diagrams modeled after classic RCT builder icons.
 * Every piece type has a distinct visual silhouette (direction, slope, bank, radius, special).
 */
export function TrackPieceIcon({
  type,
  className = 'h-7 w-7',
}: TrackPieceIconProps) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      {renderPieceGlyph(type)}
    </svg>
  );
}

function CornerBadge({
  text,
  color = '#94a3b8',
  x = 26,
  y = 29,
}: {
  text: string;
  color?: string;
  x?: number;
  y?: number;
}) {
  return (
    <text
      x={x}
      y={y}
      textAnchor="middle"
      fontSize="7.5"
      fontWeight="800"
      fontFamily="ui-sans-serif, system-ui, sans-serif"
      fill={color}
    >
      {text}
    </text>
  );
}

function SlopeArrow({
  dir,
  x = 26,
  y = 8,
}: {
  dir: 'up' | 'down';
  x?: number;
  y?: number;
}) {
  if (dir === 'up') {
    return (
      <path
        d={`M ${x} ${y + 3} L ${x} ${y - 3} M ${x - 2.5} ${y - 0.5} L ${x} ${y - 3} L ${x + 2.5} ${y - 0.5}`}
        stroke="#4ade80"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    );
  }
  return (
    <path
      d={`M ${x} ${y - 3} L ${x} ${y + 3} M ${x - 2.5} ${y + 0.5} L ${x} ${y + 3} L ${x + 2.5} ${y + 0.5}`}
      stroke="#38bdf8"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  );
}

function BankArc({ side }: { side: 'l' | 'r' }) {
  return (
    <path
      d={
        side === 'l'
          ? 'M 22 6 A 6 6 0 0 0 27 11 M 22 6 L 24 4.5 M 22 6 L 23.5 8'
          : 'M 10 6 A 6 6 0 0 1 5 11 M 10 6 L 8 4.5 M 10 6 L 8.5 8'
      }
      stroke="#fbbf24"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  );
}

function renderPieceGlyph(type: TrackPieceType) {
  switch (type) {
    // ── BASIC ──────────────────────────────────────────────────────────────
    case 'station':
      return (
        <>
          <rect
            x="4"
            y="19"
            width="24"
            height="5"
            rx="1"
            fill="#b45309"
            stroke="#fbbf24"
            strokeWidth="1.1"
          />
          <path
            d="M 5 16 H 27 M 5 12 H 27"
            stroke="#e2e8f0"
            strokeWidth="1.7"
            strokeLinecap="round"
          />
          <path
            d="M 8 11 V 17 M 13 11 V 17 M 19 11 V 17 M 24 11 V 17"
            stroke="#94a3b8"
            strokeWidth="1.3"
          />
          <path
            d="M 7 7 H 25 L 27 10 H 5 Z"
            fill="#ef4444"
            stroke="#fca5a5"
            strokeWidth="1"
          />
        </>
      );

    case 'straight':
      return (
        <>
          <path
            d="M 12 27 V 6 M 20 27 V 6"
            stroke="#e2e8f0"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <path
            d="M 10 23 H 22 M 10 18 H 22 M 10 13 H 22 M 10 8 H 22"
            stroke="#94a3b8"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
          <path
            d="M 13.5 7 L 16 4 L 18.5 7"
            stroke="#38bdf8"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      );

    case 'brakes':
      return (
        <>
          <path
            d="M 12 27 V 5 M 20 27 V 5"
            stroke="#e2e8f0"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          <rect
            x="7"
            y="10"
            width="3.5"
            height="12"
            rx="1"
            fill="#f59e0b"
            stroke="#fde68a"
            strokeWidth="0.9"
          />
          <rect
            x="21.5"
            y="10"
            width="3.5"
            height="12"
            rx="1"
            fill="#f59e0b"
            stroke="#fde68a"
            strokeWidth="0.9"
          />
          <path
            d="M 12 16 H 20 M 12 12 H 20 M 12 20 H 20"
            stroke="#94a3b8"
            strokeWidth="1.3"
          />
        </>
      );

    case 'block_brakes':
      return (
        <>
          <path
            d="M 12 27 V 5 M 20 27 V 5"
            stroke="#e2e8f0"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          <rect
            x="7"
            y="11"
            width="3.5"
            height="12"
            rx="1"
            fill="#ef4444"
            stroke="#fca5a5"
            strokeWidth="0.9"
          />
          <rect
            x="21.5"
            y="11"
            width="3.5"
            height="12"
            rx="1"
            fill="#ef4444"
            stroke="#fca5a5"
            strokeWidth="0.9"
          />
          <circle cx="26" cy="7" r="2.6" fill="#22c55e" stroke="#bbf7d0" strokeWidth="0.9" />
          <path d="M 12 16 H 20 M 12 20 H 20" stroke="#94a3b8" strokeWidth="1.3" />
        </>
      );

    // ── SLOPES (Side Profile: Left → Right) ────────────────────────────────
    case 'flat_to_up1':
      return (
        <>
          <path
            d="M 4 24 H 13 Q 20 24 27 14"
            stroke="#e2e8f0"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          <path
            d="M 23 14 L 27.5 13.5 L 27 18"
            stroke="#4ade80"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      );

    case 'up1':
      return (
        <>
          <path
            d="M 5 24 L 27 10"
            stroke="#e2e8f0"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          <path
            d="M 9 21.5 L 10.5 24 M 15 17.5 L 16.5 20 M 21 13.8 L 22.5 16.3"
            stroke="#94a3b8"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
          <path
            d="M 22.5 10 L 27.5 9.5 L 26 14"
            stroke="#4ade80"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      );

    case 'up1_to_flat':
      return (
        <>
          <path
            d="M 4 22 Q 12 10 19 10 H 28"
            stroke="#e2e8f0"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          <path
            d="M 24.5 7.5 L 28 10 L 24.5 12.5"
            stroke="#4ade80"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      );

    case 'up1_to_up2':
      return (
        <>
          <path
            d="M 4 25 L 13 19 Q 20 14 25 5"
            stroke="#e2e8f0"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          <path
            d="M 21.5 6.5 L 25.5 4.5 L 26.5 9"
            stroke="#4ade80"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <CornerBadge text="2×" color="#4ade80" x={25} y={28} />
        </>
      );

    case 'up2':
      return (
        <>
          <path
            d="M 8 27 L 24 5"
            stroke="#e2e8f0"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          <path
            d="M 11 23 L 13.5 24.5 M 15 17.5 L 17.5 19 M 19 12 L 21.5 13.5"
            stroke="#94a3b8"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
          <path
            d="M 20 6.5 L 24.5 4.5 L 25 9.5"
            stroke="#4ade80"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <CornerBadge text="2×" color="#4ade80" x={25} y={28} />
        </>
      );

    case 'up2_to_up1':
      return (
        <>
          <path
            d="M 6 27 Q 12 15 19 11 L 28 7"
            stroke="#e2e8f0"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          <path
            d="M 24 6 L 28.5 6.8 L 26.5 10.8"
            stroke="#4ade80"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      );

    case 'flat_to_down1':
      return (
        <>
          <path
            d="M 4 10 H 13 Q 20 10 27 21"
            stroke="#e2e8f0"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          <path
            d="M 27 16.5 L 27.5 21.5 L 23 20.5"
            stroke="#38bdf8"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      );

    case 'down1':
      return (
        <>
          <path
            d="M 5 10 L 27 24"
            stroke="#e2e8f0"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          <path
            d="M 10.5 10.5 L 9 13 M 16.5 14.5 L 15 17 M 22.5 18.5 L 21 21"
            stroke="#94a3b8"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
          <path
            d="M 26 20 L 27.5 24.5 L 22.5 24"
            stroke="#38bdf8"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      );

    case 'down1_to_flat':
      return (
        <>
          <path
            d="M 4 11 Q 12 23 19 23 H 28"
            stroke="#e2e8f0"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          <path
            d="M 24.5 20.5 L 28 23 L 24.5 25.5"
            stroke="#38bdf8"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      );

    case 'down1_to_down2':
      return (
        <>
          <path
            d="M 4 7 L 13 13 Q 20 18 25 27"
            stroke="#e2e8f0"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          <path
            d="M 26.5 23 L 25.5 27.5 L 21.5 25.5"
            stroke="#38bdf8"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <CornerBadge text="2×" color="#38bdf8" x={25} y={10} />
        </>
      );

    case 'down2':
      return (
        <>
          <path
            d="M 8 5 L 24 27"
            stroke="#e2e8f0"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          <path
            d="M 13.5 7.5 L 11 9 M 17.5 13 L 15 14.5 M 21.5 18.5 L 19 20"
            stroke="#94a3b8"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
          <path
            d="M 25 22.5 L 24.5 27.5 L 20 25.5"
            stroke="#38bdf8"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <CornerBadge text="2×" color="#38bdf8" x={25} y={10} />
        </>
      );

    case 'down2_to_down1':
      return (
        <>
          <path
            d="M 6 6 Q 12 18 19 22 L 28 25"
            stroke="#e2e8f0"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          <path
            d="M 26.5 21.2 L 28.5 25.2 L 24 26"
            stroke="#38bdf8"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      );

    // ── BANKING (Front-perspective tilted track cross-section) ─────────────
    case 'flat_to_bank_l':
      return (
        <>
          <path d="M 8 24 H 24" stroke="#64748b" strokeWidth="2" strokeLinecap="round" />
          <path
            d="M 7 12 L 25 20"
            stroke="#e2e8f0"
            strokeWidth="2.6"
            strokeLinecap="round"
          />
          <circle cx="8" cy="12.5" r="1.8" fill="#fbbf24" />
          <circle cx="24" cy="19.5" r="1.8" fill="#fbbf24" />
          <BankArc side="l" />
        </>
      );

    case 'flat_to_bank_r':
      return (
        <>
          <path d="M 8 24 H 24" stroke="#64748b" strokeWidth="2" strokeLinecap="round" />
          <path
            d="M 7 20 L 25 12"
            stroke="#e2e8f0"
            strokeWidth="2.6"
            strokeLinecap="round"
          />
          <circle cx="8" cy="19.5" r="1.8" fill="#fbbf24" />
          <circle cx="24" cy="12.5" r="1.8" fill="#fbbf24" />
          <BankArc side="r" />
        </>
      );

    case 'bank_straight_l':
      return (
        <>
          <path
            d="M 7 10 L 25 22"
            stroke="#e2e8f0"
            strokeWidth="2.8"
            strokeLinecap="round"
          />
          <circle cx="8" cy="10.5" r="2" fill="#fbbf24" />
          <circle cx="24" cy="21.5" r="2" fill="#fbbf24" />
          <path d="M 16 16 V 26" stroke="#94a3b8" strokeWidth="1.6" strokeLinecap="round" />
        </>
      );

    case 'bank_straight_r':
      return (
        <>
          <path
            d="M 7 22 L 25 10"
            stroke="#e2e8f0"
            strokeWidth="2.8"
            strokeLinecap="round"
          />
          <circle cx="8" cy="21.5" r="2" fill="#fbbf24" />
          <circle cx="24" cy="10.5" r="2" fill="#fbbf24" />
          <path d="M 16 16 V 26" stroke="#94a3b8" strokeWidth="1.6" strokeLinecap="round" />
        </>
      );

    case 'bank_l_to_flat':
      return (
        <>
          <path d="M 7 13 L 25 21" stroke="#64748b" strokeWidth="2" strokeLinecap="round" />
          <path d="M 6 24 H 26" stroke="#e2e8f0" strokeWidth="2.6" strokeLinecap="round" />
          <circle cx="8" cy="24" r="1.8" fill="#38bdf8" />
          <circle cx="24" cy="24" r="1.8" fill="#38bdf8" />
          <path
            d="M 22 10 L 22 16 M 19.5 13.5 L 22 16 L 24.5 13.5"
            stroke="#38bdf8"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      );

    case 'bank_r_to_flat':
      return (
        <>
          <path d="M 7 21 L 25 13" stroke="#64748b" strokeWidth="2" strokeLinecap="round" />
          <path d="M 6 24 H 26" stroke="#e2e8f0" strokeWidth="2.6" strokeLinecap="round" />
          <circle cx="8" cy="24" r="1.8" fill="#38bdf8" />
          <circle cx="24" cy="24" r="1.8" fill="#38bdf8" />
          <path
            d="M 10 10 L 10 16 M 7.5 13.5 L 10 16 L 12.5 13.5"
            stroke="#38bdf8"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      );

    // ── TURNS (Top-down curved track + radius badge + bank/slope cue) ──────
    case 'turn_small_l':
    case 'turn_med_l':
    case 'turn_large_l':
    case 'turn_small_bank_l':
    case 'turn_med_bank_l':
    case 'turn_large_bank_l':
    case 'turn_small_up1_l':
    case 'turn_med_up1_l':
    case 'turn_small_down1_l':
    case 'turn_med_down1_l': {
      const size = type.includes('small')
        ? 'S'
        : type.includes('med')
          ? 'M'
          : 'L';
      const isBanked = type.includes('bank');
      const isUp = type.includes('up1');
      const isDown = type.includes('down1');
      const arcD =
        size === 'S'
          ? 'M 21 26 V 19 Q 21 12 12 12 H 7'
          : size === 'M'
            ? 'M 22 27 V 20 Q 22 9 10 9 H 6'
            : 'M 24 27 Q 24 7 6 7';
      return (
        <>
          <path
            d={arcD}
            stroke={isBanked ? '#fde68a' : '#e2e8f0'}
            strokeWidth="2.8"
            strokeLinecap="round"
          />
          <path
            d={
              size === 'L'
                ? 'M 9.5 4.5 L 5.5 7 L 9.5 9.5'
                : size === 'M'
                  ? 'M 9.5 6.5 L 5.5 9 L 9.5 11.5'
                  : 'M 10.5 9.5 L 6.5 12 L 10.5 14.5'
            }
            stroke="#38bdf8"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {isBanked && <BankArc side="l" />}
          {isUp && <SlopeArrow dir="up" x={8} y={23} />}
          {isDown && <SlopeArrow dir="down" x={8} y={23} />}
          <CornerBadge
            text={isBanked ? `${size}∠` : size}
            color={isBanked ? '#fbbf24' : '#94a3b8'}
            x={26}
            y={28}
          />
        </>
      );
    }

    case 'turn_small_r':
    case 'turn_med_r':
    case 'turn_large_r':
    case 'turn_small_bank_r':
    case 'turn_med_bank_r':
    case 'turn_large_bank_r':
    case 'turn_small_up1_r':
    case 'turn_med_up1_r':
    case 'turn_small_down1_r':
    case 'turn_med_down1_r': {
      const size = type.includes('small')
        ? 'S'
        : type.includes('med')
          ? 'M'
          : 'L';
      const isBanked = type.includes('bank');
      const isUp = type.includes('up1');
      const isDown = type.includes('down1');
      const arcD =
        size === 'S'
          ? 'M 11 26 V 19 Q 11 12 20 12 H 25'
          : size === 'M'
            ? 'M 10 27 V 20 Q 10 9 22 9 H 26'
            : 'M 8 27 Q 8 7 26 7';
      return (
        <>
          <path
            d={arcD}
            stroke={isBanked ? '#fde68a' : '#e2e8f0'}
            strokeWidth="2.8"
            strokeLinecap="round"
          />
          <path
            d={
              size === 'L'
                ? 'M 22.5 4.5 L 26.5 7 L 22.5 9.5'
                : size === 'M'
                  ? 'M 22.5 6.5 L 26.5 9 L 22.5 11.5'
                  : 'M 21.5 9.5 L 25.5 12 L 21.5 14.5'
            }
            stroke="#38bdf8"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {isBanked && <BankArc side="r" />}
          {isUp && <SlopeArrow dir="up" x={24} y={23} />}
          {isDown && <SlopeArrow dir="down" x={24} y={23} />}
          <CornerBadge
            text={isBanked ? `${size}∠` : size}
            color={isBanked ? '#fbbf24' : '#94a3b8'}
            x={6}
            y={28}
          />
        </>
      );
    }

    case 's_bend_l':
      return (
        <>
          <path
            d="M 21 27 C 21 19 11 15 11 6"
            stroke="#e2e8f0"
            strokeWidth="2.8"
            strokeLinecap="round"
          />
          <path
            d="M 8.5 9 L 11 5.5 L 13.5 9"
            stroke="#38bdf8"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      );

    case 's_bend_r':
      return (
        <>
          <path
            d="M 11 27 C 11 19 21 15 21 6"
            stroke="#e2e8f0"
            strokeWidth="2.8"
            strokeLinecap="round"
          />
          <path
            d="M 18.5 9 L 21 5.5 L 23.5 9"
            stroke="#38bdf8"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      );

    // ── SPECIAL: HELICES, LOOPS, CORKSCREWS ───────────────────────────────
    case 'helix_small_up_l':
    case 'helix_small_up_r':
    case 'helix_small_down_l':
    case 'helix_small_down_r':
    case 'helix_med_up_l':
    case 'helix_med_up_r':
    case 'helix_med_down_l':
    case 'helix_med_down_r': {
      const isUp = type.includes('_up_');
      const isLeft = type.endsWith('_l');
      const isMed = type.includes('_med_');
      return (
        <>
          {/* Spiral coil */}
          <path
            d={
              isLeft
                ? 'M 21 25 C 26 25 26 17 16 17 C 6 17 6 9 16 9 C 22 9 24 12 22 14'
                : 'M 11 25 C 6 25 6 17 16 17 C 26 17 26 9 16 9 C 10 9 8 12 10 14'
            }
            stroke="#e2e8f0"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
          <SlopeArrow dir={isUp ? 'up' : 'down'} x={isLeft ? 7 : 25} y={8} />
          <CornerBadge text={isMed ? 'M' : 'S'} color="#fbbf24" x={isLeft ? 7 : 25} y={28} />
        </>
      );
    }

    case 'loop_l':
    case 'loop_r': {
      const isLeft = type === 'loop_l';
      return (
        <>
          <path
            d="M 4 25 H 11 M 21 25 H 28"
            stroke="#94a3b8"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <circle
            cx="16"
            cy="14.5"
            r="8.5"
            stroke="#fbbf24"
            strokeWidth="2.6"
          />
          <path
            d={
              isLeft
                ? 'M 11 19 L 7.5 16 L 11 13'
                : 'M 21 19 L 24.5 16 L 21 13'
            }
            stroke="#38bdf8"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <CornerBadge text={isLeft ? 'L' : 'R'} color="#e2e8f0" x={27} y={9} />
        </>
      );
    }

    case 'corkscrew_l':
    case 'corkscrew_r': {
      const isLeft = type === 'corkscrew_l';
      return (
        <>
          <path
            d={
              isLeft
                ? 'M 27 23 C 22 23 22 8 16 8 C 10 8 10 23 5 23'
                : 'M 5 23 C 10 23 10 8 16 8 C 22 8 22 23 27 23'
            }
            stroke="#f472b6"
            strokeWidth="2.5"
            strokeLinecap="round"
          />
          <path
            d="M 11 15 C 14 11 18 11 21 15"
            stroke="#fde68a"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
          <path
            d={
              isLeft
                ? 'M 8 20 L 4.5 23 L 8 26'
                : 'M 24 20 L 27.5 23 L 24 26'
            }
            stroke="#38bdf8"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <CornerBadge text={isLeft ? 'L' : 'R'} color="#e2e8f0" x={27} y={9} />
        </>
      );
    }
  }
}

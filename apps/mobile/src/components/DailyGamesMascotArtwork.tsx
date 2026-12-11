"use client";

import { useState } from "react";
import MascotImage from "@/components/MascotImage";

export default function DailyGamesMascotArtwork() {
  const [isBaseArtworkLoaded, setIsBaseArtworkLoaded] = useState(false);
  const [isLogoHeadLoaded, setIsLogoHeadLoaded] = useState(false);
  const [isInitialBlinkComplete, setIsInitialBlinkComplete] = useState(false);
  const isCompositeReady = isBaseArtworkLoaded && isLogoHeadLoaded;
  const blinkPhaseClass = isInitialBlinkComplete ? "" : "daily-games-mascot-eye-copy--initial";

  return (
    <div className="relative -mx-5 -mt-14 mb-5 aspect-[1.05/1] shrink-0 overflow-hidden rounded-t-3xl bg-fair-50">
      <MascotImage
        src="/deal-detective-case-mascot-wide.webp"
        darkSrc="/deal-detective-case-mascot-wide.webp"
        alt="Dodgy Deal mascot investigating supermarket deals"
        width={1024}
        height={931}
        sizes="(max-width: 480px) calc(100vw - 32px), 432px"
        unoptimized
        onLoad={() => setIsBaseArtworkLoaded(true)}
        className={`h-full w-full object-cover ${isCompositeReady ? "opacity-100" : "opacity-0"}`}
      />
      <svg
        className={`pointer-events-none absolute inset-0 h-full w-full ${isCompositeReady ? "" : "invisible mascot-image-animation-pending"}`}
        viewBox="0 0 1315 1196"
        preserveAspectRatio="xMidYMid slice"
        aria-hidden="true"
      >
        <defs>
          <filter id="daily-games-mascot-ink-match" colorInterpolationFilters="sRGB">
            <feComponentTransfer>
              <feFuncR type="gamma" amplitude="1" exponent="1.4" offset="0" />
              <feFuncG type="gamma" amplitude="1" exponent="1.33" offset="0" />
              <feFuncB type="gamma" amplitude="1" exponent="1.1" offset="0" />
            </feComponentTransfer>
          </filter>
          <clipPath id="daily-games-mascot-left-eye-clip" clipPathUnits="userSpaceOnUse">
            <ellipse cx="572" cy="556" rx="94" ry="87" />
          </clipPath>
          <clipPath id="daily-games-mascot-right-eye-clip" clipPathUnits="userSpaceOnUse">
            <ellipse cx="800" cy="548" rx="98" ry="94" />
          </clipPath>
        </defs>

        <path
          d="M 965 684 L 1009 660 M 1030 743 L 1058 696 M 1115 769 L 1116 720"
          fill="none"
          stroke="#fff"
          strokeWidth="24"
          strokeLinecap="round"
        />

        <image
          id="daily-games-mascot-logo-head"
          href="/auth-mascot.png"
          x="220"
          y="138"
          width="909"
          height="605"
          filter="url(#daily-games-mascot-ink-match)"
          onLoad={() => setIsLogoHeadLoaded(true)}
        />

        <ellipse className="daily-games-mascot-eye-mask" cx="572" cy="556" rx="94" ry="87" />
        <ellipse className="daily-games-mascot-eye-mask" cx="800" cy="548" rx="98" ry="94" />

        <g
          className={`daily-games-mascot-eye-copy daily-games-mascot-eye-copy--left ${blinkPhaseClass}`}
          clipPath="url(#daily-games-mascot-left-eye-clip)"
          onAnimationEnd={() => setIsInitialBlinkComplete(true)}
        >
          <use href="#daily-games-mascot-logo-head" />
        </g>
        <g
          className={`daily-games-mascot-eye-copy daily-games-mascot-eye-copy--right ${blinkPhaseClass}`}
          clipPath="url(#daily-games-mascot-right-eye-clip)"
        >
          <use href="#daily-games-mascot-logo-head" />
        </g>
      </svg>
    </div>
  );
}

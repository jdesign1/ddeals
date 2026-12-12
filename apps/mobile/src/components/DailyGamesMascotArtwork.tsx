"use client";

import Image from "next/image";
import { useState } from "react";

const artworkSrc = "/daily-games-mascot-redrawn.webp";
// Include a narrow margin of the surrounding black head so the eye copy can
// fully cover the original eye during the blink without leaving a white seam.
const leftEyePath = "M 530.5 575.5 C 575.8 575.5 612.5 612.7 612.5 658.5 C 612.5 704.3 575.8 741.5 530.5 741.5 C 485.2 741.5 448.5 704.3 448.5 658.5 C 448.5 612.7 485.2 575.5 530.5 575.5 Z";
const rightEyePath = "M 718.5 573.5 C 764.3 573.5 801.5 611.3 801.5 658 C 801.5 704.7 764.3 742.5 718.5 742.5 C 672.7 742.5 635.5 704.7 635.5 658 C 635.5 611.3 672.7 573.5 718.5 573.5 Z";

export default function DailyGamesMascotArtwork() {
  const [isArtworkLoaded, setIsArtworkLoaded] = useState(false);
  const [isEyeSourceLoaded, setIsEyeSourceLoaded] = useState(false);
  const [isInitialBlinkComplete, setIsInitialBlinkComplete] = useState(false);
  const isCompositeReady = isArtworkLoaded && isEyeSourceLoaded;
  const blinkPhaseClass = isInitialBlinkComplete ? "" : "daily-games-mascot-eye-copy--initial";

  return (
    <div className="relative -mx-5 -mt-14 mb-5 aspect-[1.05/1] shrink-0 overflow-hidden rounded-t-3xl bg-fair-50">
      <Image
        src={artworkSrc}
        alt="Dodgy Deal mascot looking down at two supermarket price cases"
        width={1254}
        height={1254}
        sizes="(max-width: 480px) calc(100vw - 32px), 432px"
        unoptimized
        onLoad={() => setIsArtworkLoaded(true)}
        className={`h-full w-full object-cover ${isCompositeReady ? "opacity-100" : "opacity-0"}`}
      />
      <svg
        className={`pointer-events-none absolute inset-0 h-full w-full ${isCompositeReady ? "" : "invisible mascot-image-animation-pending"}`}
        viewBox="0 0 1254 1254"
        preserveAspectRatio="xMidYMid slice"
        aria-hidden="true"
      >
        <defs>
          <image
            id="daily-games-mascot-eye-source"
            href={artworkSrc}
            width="1254"
            height="1254"
            onLoad={() => setIsEyeSourceLoaded(true)}
          />
          <clipPath id="daily-games-mascot-left-eye-clip" clipPathUnits="userSpaceOnUse">
            <path d={leftEyePath} />
          </clipPath>
          <clipPath id="daily-games-mascot-right-eye-clip" clipPathUnits="userSpaceOnUse">
            <path d={rightEyePath} />
          </clipPath>
        </defs>

        <path
          className="daily-games-mascot-eye-mask"
          d={leftEyePath}
        />
        <path
          className="daily-games-mascot-eye-mask"
          d={rightEyePath}
        />
        <g
          className={`daily-games-mascot-eye-copy daily-games-mascot-eye-copy--left ${blinkPhaseClass}`}
          clipPath="url(#daily-games-mascot-left-eye-clip)"
          onAnimationEnd={() => setIsInitialBlinkComplete(true)}
        >
          <use href="#daily-games-mascot-eye-source" />
        </g>
        <g
          className={`daily-games-mascot-eye-copy daily-games-mascot-eye-copy--right ${blinkPhaseClass}`}
          clipPath="url(#daily-games-mascot-right-eye-clip)"
        >
          <use href="#daily-games-mascot-eye-source" />
        </g>
      </svg>
    </div>
  );
}

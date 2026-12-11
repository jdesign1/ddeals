"use client";

import Image from "next/image";
import { useState } from "react";

const artworkSrc = "/daily-games-mascot-redrawn.webp";
const leftEyePath = "M 546 513 C 510 513 480 544 479 581 C 478 621 506 653 542 664 C 549 665 563 665 570 664 C 606 660 633 627 633 589 C 633 547 603 516 567 513 Z";
const rightEyePath = "M 736 513 C 700 513 671 546 670 586 C 669 621 699 652 734 664 C 740 665 750 665 756 664 C 794 660 822 627 822 588 C 822 546 792 516 756 513 Z";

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

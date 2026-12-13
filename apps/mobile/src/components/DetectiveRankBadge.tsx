interface DetectiveRankBadgeProps {
  rankLabel: string | null;
  className?: string;
}

export default function DetectiveRankBadge({ rankLabel, className = "" }: DetectiveRankBadgeProps) {
  if (!rankLabel) return null;

  return (
    <span className={`inline-flex items-center rounded-full border border-fair-200 bg-white px-3 py-2 dd-type-meta dd-type-meta-strong text-fair-800 ${className}`}>
      Rank: {rankLabel}
    </span>
  );
}

"use client";

import { Info } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { UnreadListAlert } from "@/lib/notifications-context";
import WatchlistUpdateSheet from "@/components/WatchlistUpdateSheet";

export default function UnreadListItem({
  listId,
  productId,
  isUnread,
  updates,
  onUpdateClick,
  onOpenAssessment,
  productBrand,
  productImage,
  productUnit,
  updateAriaLabel = "View new deal update",
  children,
}: {
  listId: string;
  productId: string;
  isUnread: boolean;
  updates: ReadonlyArray<UnreadListAlert>;
  onUpdateClick?: () => void;
  onOpenAssessment?: (storeName: string) => void;
  productBrand?: string | null;
  productImage?: string | null;
  productUnit?: string | null;
  updateAriaLabel?: string;
  children: ReactNode;
}) {
  const [isSheetOpen, setIsSheetOpen] = useState(false);
  const [visibleUpdates, setVisibleUpdates] = useState<ReadonlyArray<UnreadListAlert>>([]);
  const [viewedUpdateId, setViewedUpdateId] = useState<string | null>(null);
  const latestUpdateId = updates[0]?.id ?? null;
  const hasViewedLatestUpdate = latestUpdateId !== null && viewedUpdateId === latestUpdateId;

  const openSheet = () => {
    if (!updates.length) return;
    setVisibleUpdates(updates);
    setViewedUpdateId(latestUpdateId);
    setIsSheetOpen(true);
    onUpdateClick?.();
  };

  const closeSheet = () => setIsSheetOpen(false);
  const openAssessment = (storeName: string) => {
    setIsSheetOpen(false);
    onOpenAssessment?.(storeName);
  };
  const clearSheet = () => setVisibleUpdates([]);

  const showUpdateButton = Boolean(onUpdateClick && isUnread && !hasViewedLatestUpdate);

  return (
    <div
      data-list-id={listId}
      data-product-id={productId}
      className="relative"
    >
      {children}
      {showUpdateButton ? (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            openSheet();
          }}
          onPointerDown={(event) => event.stopPropagation()}
          aria-label={updateAriaLabel}
          aria-expanded={isSheetOpen}
          className="absolute right-0 top-0 z-30 flex h-11 w-11 cursor-pointer items-start justify-end rounded-full p-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-alert-600 focus-visible:ring-offset-1"
        >
          <span aria-hidden="true" className="flex h-7 w-7 items-center justify-center text-alert-700">
            <Info className="h-4 w-4" strokeWidth={2.5} />
          </span>
        </button>
      ) : null}
      {(isSheetOpen || visibleUpdates.length > 0) && (
        <WatchlistUpdateSheet
          open={isSheetOpen}
          updates={visibleUpdates}
          onClose={closeSheet}
          onExited={clearSheet}
          onOpenAssessment={onOpenAssessment ? openAssessment : undefined}
          productBrand={productBrand}
          productImage={productImage}
          productUnit={productUnit}
        />
      )}
    </div>
  );
}

"use client";

import { RotateCcw } from "./Icons";

export type ActiveTab = "audit" | "queue" | "inventory";

interface TopbarProps {
  activeTab: ActiveTab;
  onTabChange: (tab: ActiveTab) => void;
  activeJobCount: number;
  isResetting: boolean;
  onResetDemo: () => void;
}

export function Topbar({
  activeTab,
  onTabChange,
  activeJobCount,
  isResetting,
  onResetDemo,
}: TopbarProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-[var(--color-border)] bg-[var(--color-card)]">
      <div className="mx-auto flex min-h-[52px] max-w-[1440px] flex-wrap items-center justify-between gap-x-2 gap-y-1 px-3 py-1.5 sm:h-14 sm:flex-nowrap sm:gap-4 sm:px-6 sm:py-0">
        <button
          type="button"
          onClick={() => onTabChange("audit")}
          aria-label="Kembali ke Meja Audit CetakTepat"
          className="flex min-h-[44px] shrink-0 items-center gap-2.5 rounded-[var(--radius-md)] px-1 text-left transition-colors hover:bg-[var(--color-background)] sm:min-h-[36px]"
        >
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[var(--radius-md)] bg-[var(--color-primary)] text-xs font-bold tracking-tight text-white">
            CT
          </span>
          <span className="text-base font-bold tracking-tight text-[var(--color-foreground)] sm:text-[17px]">
            CetakTepat
          </span>
        </button>

        <nav
          aria-label="Navigasi utama"
          className="order-3 grid w-full grid-cols-3 gap-1 sm:order-none sm:flex sm:h-14 sm:w-auto sm:items-stretch sm:gap-6"
        >
          <button
            type="button"
            title="Meja Audit (1)"
            aria-current={activeTab === "audit" ? "page" : undefined}
            onClick={() => onTabChange("audit")}
            className={`inline-flex min-h-[44px] min-w-0 shrink-0 items-center justify-center whitespace-nowrap border-b-2 px-1.5 text-[12px] transition-colors sm:h-14 sm:min-h-0 sm:px-1 sm:text-sm ${
              activeTab === "audit"
                ? "border-[var(--color-primary)] font-semibold text-[var(--color-primary)]"
                : "border-transparent font-medium text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)]"
            }`}
          >
            <span className="sm:hidden">Audit</span>
            <span className="hidden sm:inline">Meja Audit</span>
          </button>

          <button
            type="button"
            title="Antrean 3 Mesin (2)"
            aria-current={activeTab === "queue" ? "page" : undefined}
            onClick={() => onTabChange("queue")}
            className={`inline-flex min-h-[44px] min-w-0 shrink-0 items-center justify-center gap-1 whitespace-nowrap border-b-2 px-1.5 text-[12px] transition-colors sm:h-14 sm:min-h-0 sm:gap-1.5 sm:px-1 sm:text-sm ${
              activeTab === "queue"
                ? "border-[var(--color-primary)] font-semibold text-[var(--color-primary)]"
                : "border-transparent font-medium text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)]"
            }`}
          >
            <span className="sm:hidden">Antrean</span>
            <span className="hidden sm:inline">Antrean 3 Mesin</span>
            <span
              className={`tabular-nums rounded-[var(--radius-sm)] px-1.5 py-0.5 text-[11px] font-semibold ${
                activeTab === "queue"
                  ? "bg-[var(--color-primary-soft)] text-[var(--color-primary)]"
                  : "bg-[var(--color-muted)] text-[var(--color-muted-foreground)]"
              }`}
            >
              ({activeJobCount})
            </span>
          </button>

          <button
            type="button"
            title="Stok, Tarif & Log WA (3)"
            aria-current={activeTab === "inventory" ? "page" : undefined}
            onClick={() => onTabChange("inventory")}
            className={`inline-flex min-h-[44px] min-w-0 shrink-0 items-center justify-center whitespace-nowrap border-b-2 px-1.5 text-[12px] transition-colors sm:h-14 sm:min-h-0 sm:px-1 sm:text-sm ${
              activeTab === "inventory"
                ? "border-[var(--color-primary)] font-semibold text-[var(--color-primary)]"
                : "border-transparent font-medium text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)]"
            }`}
          >
            <span className="sm:hidden">Stok &amp; WA</span>
            <span className="hidden sm:inline">Stok, Tarif &amp; Log WA</span>
          </button>
        </nav>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2.5">
          <span
            className="inline-flex min-h-[32px] shrink-0 items-center gap-2 whitespace-nowrap rounded-full border border-[var(--color-border)] bg-[var(--color-muted)] px-2.5 py-1 text-[11px] font-medium text-[var(--color-foreground)] tabular-nums sm:px-3 sm:text-xs"
            title="Status 3 unit mesin produksi"
          >
            <span
              aria-hidden="true"
              className="h-2 w-2 shrink-0 rounded-full bg-[var(--color-success)]"
            />
            <span className="whitespace-nowrap">3/3 Mesin Aktif</span>
          </span>

          <button
            type="button"
            onClick={onResetDemo}
            disabled={isResetting}
            aria-label="Reset Demo"
            title="Reset Demo"
            className="grid min-h-[44px] min-w-[44px] shrink-0 place-items-center rounded-[var(--radius-md)] text-[var(--color-muted-foreground)] transition-colors hover:bg-[var(--color-muted)] hover:text-[var(--color-foreground)] disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-[34px] sm:min-w-[34px]"
          >
            <RotateCcw
              aria-hidden="true"
              className={`h-[18px] w-[18px] ${isResetting ? "animate-spin" : ""}`}
            />
          </button>
        </div>
      </div>
    </header>
  );
}

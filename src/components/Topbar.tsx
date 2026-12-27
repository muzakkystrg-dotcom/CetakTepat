"use client";

import { Cpu, FileCheck2, Layers, Package, RotateCcw } from "./Icons";

export type ActiveTab = "audit" | "queue" | "inventory";

interface TopbarProps {
  activeTab: ActiveTab;
  onTabChange: (tab: ActiveTab) => void;
  activeJobCount: number;
  engineMode: "gemini" | "deterministic";
  isResetting: boolean;
  onResetDemo: () => void;
}

export function Topbar({
  activeTab,
  onTabChange,
  activeJobCount,
  engineMode,
  isResetting,
  onResetDemo,
}: TopbarProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-[var(--color-border)] bg-[var(--color-card)]">
      <div className="mx-auto flex min-h-[56px] max-w-[1440px] flex-wrap items-center justify-between gap-x-2 gap-y-1.5 px-2.5 py-1.5 sm:flex-nowrap sm:gap-2 sm:px-5 sm:py-0">
        <button
          type="button"
          onClick={() => onTabChange("audit")}
          aria-label="Kembali ke Meja Audit CetakTepat"
          className="flex min-h-[44px] shrink-0 items-center gap-2 rounded-[var(--radius-md)] px-1 text-left transition-colors hover:bg-[var(--color-background)] sm:min-h-[36px] sm:gap-2.5"
        >
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-[var(--radius-sm)] bg-[var(--color-primary)] mono text-xs font-semibold text-white">
            CT
          </span>
          <span className="flex items-baseline gap-1.5">
            <span className="text-[15px] font-bold tracking-tight text-[var(--color-primary)]">
              CetakTepat
            </span>
            <span className="hidden text-xs font-medium text-[var(--color-muted-foreground)] sm:inline">
              Preflight
            </span>
          </span>
        </button>

        <nav
          aria-label="Navigasi utama"
          className="order-3 grid w-full grid-cols-3 gap-1 sm:order-none sm:flex sm:w-auto sm:items-center"
        >
          <button
            type="button"
            title="Meja Audit (1)"
            aria-current={activeTab === "audit" ? "page" : undefined}
            onClick={() => onTabChange("audit")}
            className={`inline-flex min-h-[44px] min-w-0 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-[var(--radius-md)] border px-1.5 py-1.5 text-[11px] transition-colors sm:min-h-[34px] sm:gap-1.5 sm:px-2.5 sm:text-[13px] ${
              activeTab === "audit"
                ? "border-[var(--color-border)] bg-[var(--color-muted)] font-semibold text-[var(--color-primary)]"
                : "border-transparent bg-transparent font-medium text-[var(--color-muted-foreground)] hover:bg-[var(--color-background)] hover:text-[var(--color-foreground)]"
            }`}
          >
            <FileCheck2 aria-hidden="true" className="hidden h-3.5 w-3.5 shrink-0 sm:block" />
            <span className="sm:hidden">Audit</span>
            <span className="hidden sm:inline">Meja Audit</span>
          </button>

          <button
            type="button"
            title="Antrean 3 Mesin (2)"
            aria-current={activeTab === "queue" ? "page" : undefined}
            onClick={() => onTabChange("queue")}
            className={`inline-flex min-h-[44px] min-w-0 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-[var(--radius-md)] border px-1.5 py-1.5 text-[11px] transition-colors sm:min-h-[34px] sm:gap-1.5 sm:px-2.5 sm:text-[13px] ${
              activeTab === "queue"
                ? "border-[var(--color-border)] bg-[var(--color-muted)] font-semibold text-[var(--color-primary)]"
                : "border-transparent bg-transparent font-medium text-[var(--color-muted-foreground)] hover:bg-[var(--color-background)] hover:text-[var(--color-foreground)]"
            }`}
          >
            <Layers aria-hidden="true" className="hidden h-3.5 w-3.5 shrink-0 sm:block" />
            <span className="sm:hidden">Antrean</span>
            <span className="hidden sm:inline">Antrean 3 Mesin</span>
            <span
              className={`mono shrink-0 rounded-[var(--radius-sm)] px-1 py-0.5 text-[10px] font-semibold sm:px-1.5 sm:text-[11px] ${
                activeTab === "queue"
                  ? "bg-white text-[var(--color-primary)]"
                  : "bg-[var(--color-muted)] text-[var(--color-secondary)]"
              }`}
            >
              {activeJobCount}
            </span>
          </button>

          <button
            type="button"
            title="Stok, Tarif & Log WA (3)"
            aria-current={activeTab === "inventory" ? "page" : undefined}
            onClick={() => onTabChange("inventory")}
            className={`inline-flex min-h-[44px] min-w-0 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-[var(--radius-md)] border px-1.5 py-1.5 text-[11px] transition-colors sm:min-h-[34px] sm:gap-1.5 sm:px-2.5 sm:text-[13px] ${
              activeTab === "inventory"
                ? "border-[var(--color-border)] bg-[var(--color-muted)] font-semibold text-[var(--color-primary)]"
                : "border-transparent bg-transparent font-medium text-[var(--color-muted-foreground)] hover:bg-[var(--color-background)] hover:text-[var(--color-foreground)]"
            }`}
          >
            <Package aria-hidden="true" className="hidden h-3.5 w-3.5 shrink-0 sm:block" />
            <span className="sm:hidden">Stok &amp; WA</span>
            <span className="hidden sm:inline">Stok, Tarif &amp; Log WA</span>
          </button>
        </nav>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <span
            className="inline-flex min-h-[32px] shrink-0 items-center gap-1 whitespace-nowrap rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-background)] px-1.5 py-1 text-[11px] font-medium text-[var(--color-secondary)] sm:gap-1.5 sm:px-2 sm:text-xs"
            title="Mode mesin orkestrasi agen saat ini"
          >
            <Cpu aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-[var(--color-primary)]" />
            <span className="mono hidden whitespace-nowrap md:inline">
              {engineMode === "gemini" ? "Det + Gemini" : "Deterministik"}
            </span>
            <span className="mono whitespace-nowrap md:hidden">
              {engineMode === "gemini" ? "Gemini" : "Det"}
            </span>
          </span>

          <button
            type="button"
            onClick={onResetDemo}
            disabled={isResetting}
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[var(--radius-md)] border border-[var(--color-destructive-border)] bg-[var(--color-card)] px-2.5 py-1.5 text-xs font-semibold text-[var(--color-destructive-ink)] transition-colors hover:bg-[var(--color-destructive-soft)] disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-[34px]"
          >
            <RotateCcw aria-hidden="true" className={`h-3.5 w-3.5 shrink-0 ${isResetting ? "animate-spin" : ""}`} />
            <span className="hidden sm:inline">
              {isResetting ? "Mereset..." : "Reset Demo"}
            </span>
            <span className="sm:hidden">Reset</span>
          </button>
        </div>
      </div>
    </header>
  );
}

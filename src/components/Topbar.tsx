"use client";

import { FileCheck2, Package, Printer, RotateCcw } from "./Icons";

export type ActiveTab = "audit" | "queue" | "inventory";

interface TopbarProps {
  activeTab: ActiveTab;
  onTabChange: (tab: ActiveTab) => void;
  activeJobCount: number;
  isResetting: boolean;
  onResetDemo: () => void;
}

const destinations = [
  { id: "audit", label: "Meja audit", short: "Audit", Icon: FileCheck2 },
  { id: "queue", label: "Antrean mesin", short: "Antrean", Icon: Printer },
  { id: "inventory", label: "Stok, tarif & WA", short: "Stok & WA", Icon: Package },
] as const;

export function Topbar({ activeTab, onTabChange, activeJobCount, isResetting, onResetDemo }: TopbarProps) {
  return (
    <header className="press-header">
      <div className="press-width press-bar">
        <button type="button" className="press-brand" onClick={() => onTabChange("audit")} aria-label="Kembali ke Meja Audit CetakTepat">
          <span aria-hidden="true">CT</span>CetakTepat
        </button>
        <nav aria-label="Navigasi utama">
          {destinations.map(({ id, label, short, Icon }, i) => (
            <button key={id} type="button" title={`${label} (${i + 1})`} aria-keyshortcuts={String(i + 1)}
              aria-current={activeTab === id ? "page" : undefined} onClick={() => onTabChange(id)}>
              <Icon size={17} aria-hidden="true" />
              <span className="hidden lg:inline">{label}</span>
              <span className="lg:hidden">{short}</span>
              {id === "queue" && <span className="press-count mono">{activeJobCount}</span>}
            </button>
          ))}
        </nav>
        <button type="button" className="press-reset" onClick={onResetDemo} disabled={isResetting} aria-label="Reset Data Demo">
          <RotateCcw size={15} aria-hidden="true" className={isResetting ? "animate-spin" : undefined} />
          {isResetting ? "Mereset..." : "Reset demo"}
        </button>
      </div>
    </header>
  );
}

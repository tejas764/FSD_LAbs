// @vitest-environment jsdom
import "@testing-library/jest-dom";
import { describe, it, expect, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) =>
      opts ? `${key}(${JSON.stringify(opts)})` : key,
  }),
}));

vi.mock("@/components/composed/map-reporter-view", () => ({
  MapReporterView: (_props: Record<string, unknown>) => (
    <div data-testid="map-reporter-view" role="region" aria-label="map" />
  ),
}));

vi.mock("@/components/composed/report-sidebar", () => ({
  ReportSidebar: ({ crisisSelector }: { crisisSelector?: React.ReactNode }) => (
    <div data-testid="report-sidebar">{crisisSelector}</div>
  ),
}));

vi.mock("@/components/ui/sidebar", () => ({
  useSidebar: () => ({ state: "expanded", isMobile: false }),
}));

vi.mock("@/lib/report-panel-context", () => ({
  useReportPanel: () => ({ collapsed: false, toggle: () => { } }),
}));

vi.mock("@/components/composed/crisis-selector", () => ({
  CrisisSelector: (props: { selectedId: string | null; onSelect: (id: string) => void }) => (
    <div data-testid="crisis-selector" data-selected={props.selectedId ?? ""} />
  ),
}));

import LandingPage from "./page";

describe("Reporter landing page", () => {
  it("updates the displayed local date at midnight while the page is open", () => {
    vi.useFakeTimers();
    try {
      const evening = new Date(2026, 0, 15, 23, 59, 59, 900);
      const format = new Intl.DateTimeFormat(undefined, {
        weekday: "long", month: "long", day: "numeric", year: "numeric",
      });
      vi.setSystemTime(evening);
      render(<LandingPage />);
      const label = screen.getByText(format.format(evening));
      act(() => {
        vi.advanceTimersByTime(200);
      });
      expect(label).toHaveTextContent(format.format(new Date(2026, 0, 16)));
    } finally {
      cleanup();
      vi.useRealTimers();
    }
  });

  it("renders the map reporter view", () => {
    render(<LandingPage />);
    expect(screen.getByTestId("map-reporter-view")).toBeInTheDocument();
  });

  it("renders FAB link with i18n aria-label pointing to /report", () => {
    render(<LandingPage />);
    const fab = screen.getByRole("link", {
      name: "reporter.actions.new_report",
    });
    expect(fab).toBeInTheDocument();
    expect(fab).toHaveAttribute("href", "/report");
  });

  it("renders skip-to-list anchor for keyboard users", () => {
    render(<LandingPage />);
    expect(
      screen.getByRole("link", { name: "map.skip_to_list" }),
    ).toBeInTheDocument();
  });

  it("renders CrisisSelector in sidebar area", () => {
    render(<LandingPage />);
    expect(screen.getByTestId("crisis-selector")).toBeInTheDocument();
  });
});

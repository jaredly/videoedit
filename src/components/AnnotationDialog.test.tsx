import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AnnotationDialog } from "./AnnotationDialog";

const fonts = [
  { family: "Helvetica", supportsBold: true },
  { family: "Monaco", supportsBold: false },
];

describe("AnnotationDialog", () => {
  it("validates and applies canonical settings", async () => {
    const onApply = vi.fn();
    render(
      <AnnotationDialog
        settings={null}
        fonts={fonts}
        fontError={null}
        mediaWidth={1920}
        mediaHeight={1080}
        onApply={onApply}
        onRemove={vi.fn()}
        onDismiss={vi.fn()}
      />,
    );

    await waitFor(() => expect(screen.getByRole("combobox", { name: "Font" })).toHaveFocus());
    expect(screen.getByRole("spinbutton", { name: "Font size" })).toHaveValue(60);
    expect(screen.getByRole("spinbutton", { name: "Edge margin" })).toHaveValue(43);

    fireEvent.change(screen.getByRole("spinbutton", { name: "Font size" }), {
      target: { value: "7" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(screen.getByText(/Font size must be/)).toBeInTheDocument();
    expect(onApply).not.toHaveBeenCalled();

    fireEvent.change(screen.getByRole("spinbutton", { name: "Font size" }), {
      target: { value: "48" },
    });
    fireEvent.change(screen.getByLabelText("Color"), { target: { value: "#AABBCC" } });
    fireEvent.click(screen.getByRole("button", { name: "Top left" }));
    fireEvent.change(screen.getByRole("spinbutton", { name: "Edge margin" }), {
      target: { value: "20" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(onApply).toHaveBeenCalledWith({
      fontFamily: "Helvetica",
      fontSizePx: 48,
      color: "#aabbcc",
      bold: true,
      position: "top-left",
      marginPx: 20,
    });
  });

  it("handles unsupported weight, missing saved fonts, focus trapping, removal, and Escape", () => {
    const onRemove = vi.fn();
    const onDismiss = vi.fn();
    render(
      <AnnotationDialog
        settings={{
          fontFamily: "Missing Family",
          fontSizePx: 36,
          color: "#ffffff",
          bold: true,
          position: "center",
          marginPx: 12,
        }}
        fonts={fonts}
        fontError="System font list fell back."
        mediaWidth={320}
        mediaHeight={180}
        onApply={vi.fn()}
        onRemove={onRemove}
        onDismiss={onDismiss}
      />,
    );

    expect(screen.getByRole("option", { name: "Missing Family (missing)" })).toBeInTheDocument();
    expect(screen.getByText("System font list fell back.")).toBeInTheDocument();
    expect(screen.getByRole("spinbutton", { name: "Edge margin" })).toBeDisabled();
    fireEvent.change(screen.getByRole("combobox", { name: "Font" }), {
      target: { value: "Monaco" },
    });
    expect(screen.getByRole("checkbox", { name: "Bold" })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Bold" })).toBeDisabled();

    const apply = screen.getByRole("button", { name: "Apply" });
    apply.focus();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Tab" });
    expect(screen.getByRole("combobox", { name: "Font" })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Remove annotation" }));
    expect(onRemove).toHaveBeenCalledOnce();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onDismiss).toHaveBeenCalledOnce();
  });
});

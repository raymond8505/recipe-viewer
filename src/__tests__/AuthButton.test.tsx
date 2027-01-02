import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { useRouter } from "next/navigation";
import AuthButton from "@/components/AuthButton";
import { loginWithPassword, logout } from "@/lib/api/auth";

vi.mock("@/lib/api/auth", () => ({
  loginWithPassword: vi.fn(),
  logout: vi.fn(),
}));

describe("AuthButton", () => {
  let mockRefresh: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.mocked(loginWithPassword).mockReset();
    vi.mocked(logout).mockReset();
    mockRefresh = vi.fn();
    vi.mocked(useRouter).mockReturnValue({
      push: vi.fn(),
      replace: vi.fn(),
      prefetch: vi.fn(),
      back: vi.fn(),
      refresh: mockRefresh,
    });
  });

  function submitPassword(password: string) {
    fireEvent.click(screen.getByRole("button", { name: "Login" }));
    fireEvent.change(screen.getByPlaceholderText("Password"), {
      target: { value: password },
    });
    fireEvent.submit(screen.getByPlaceholderText("Password").closest("form")!);
  }

  it("logs in with the typed password and refreshes the page", async () => {
    vi.mocked(loginWithPassword).mockResolvedValue(true);
    render(<AuthButton isLoggedIn={false} />);

    submitPassword("hunter2");

    await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
    expect(loginWithPassword).toHaveBeenCalledWith("hunter2");
    expect(screen.queryByPlaceholderText("Password")).not.toBeInTheDocument();
  });

  it("keeps the dialog open with an error when the password is wrong", async () => {
    vi.mocked(loginWithPassword).mockResolvedValue(false);
    render(<AuthButton isLoggedIn={false} />);

    submitPassword("wrong");

    expect(await screen.findByText("Incorrect password.")).toBeInTheDocument();
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it("shows a retry message when the request itself fails", async () => {
    vi.mocked(loginWithPassword).mockRejectedValue(new Error("offline"));
    render(<AuthButton isLoggedIn={false} />);

    submitPassword("hunter2");

    expect(
      await screen.findByText("Something went wrong. Please try again."),
    ).toBeInTheDocument();
  });

  it("logs out and refreshes the page", async () => {
    vi.mocked(logout).mockResolvedValue();
    render(<AuthButton isLoggedIn />);

    fireEvent.click(screen.getByRole("button", { name: "Logout" }));

    await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
    expect(logout).toHaveBeenCalled();
  });
});

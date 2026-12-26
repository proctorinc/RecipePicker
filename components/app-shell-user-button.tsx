"use client";

import { UserButton } from "@clerk/nextjs";

export function AppShellUserButton() {
  return (
    <div className="hidden shrink-0 md:flex">
      <UserButton
        appearance={{
          elements: {
            userButtonAvatarBox: { width: "2.75rem", height: "2.75rem" },
          },
        }}
      />
    </div>
  );
}

"use client";

import { UserProfile } from "@clerk/nextjs";

const fullWidth = { width: "100%", maxWidth: "none" };

export function ProfileSettings() {
  return (
    <UserProfile
      appearance={{
        elements: {
          rootBox: fullWidth,
          cardBox: { ...fullWidth, height: "auto" },
        },
      }}
    />
  );
}

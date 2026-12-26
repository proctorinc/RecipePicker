import { PageIntro } from "@/components/page-shell";
import { ProfileSettings } from "@/components/profile-settings";

export const dynamic = "force-dynamic";

export default function ProfileSettingsPage() {
  return (
    <>
      <PageIntro title="My profile" />
      <ProfileSettings />
    </>
  );
}

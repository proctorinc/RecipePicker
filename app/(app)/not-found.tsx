import { ErrorScreen } from "@/components/error-screen";

export default function AppNotFound() {
  return (
    <ErrorScreen
      isNotFound
      embedded
      title="That page isn't on the menu"
      description="It may have moved, or the link may be out of date."
    />
  );
}

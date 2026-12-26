import { ErrorScreen } from "@/components/error-screen";

export default function AppNotFound() {
  return (
    <ErrorScreen
      embedded
      title="That recipe isn't on the menu"
      description="The page you were looking for may have moved, or the link may be out of date."
    />
  );
}

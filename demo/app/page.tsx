// The one page of the site. It is prerendered at build time and served
// from the CDN: it reads nothing from a request.
import { Screen } from "@/components/screen";

export const dynamic = "force-static";

export default function Page() {
  return <Screen version={process.env.NEXT_PUBLIC_VERBUM_VERSION ?? "0.0.0"} />;
}
